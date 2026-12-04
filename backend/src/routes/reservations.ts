import { Router } from "express";
import { DeskCodeAction, Prisma, ReservationStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAdmin, requireAuth } from "../middleware/auth";
import { deskCodeVerificationLimiter } from "../middleware/deskCodeRateLimit";
import { ApiError, asyncHandler } from "../utils/http";
import { sanitizeUser } from "../utils/serialize";
import { sendMail } from "../services/mailer";
import { consumeDeskCode } from "../services/deskCode";
import { assertBorrowable } from "../services/credits";
import {
  assertSlotFree,
  lockItemForHold,
  pendingHoldCutoff,
} from "../services/hold";
import { releaseSlot } from "../services/waitlist";
import {
  asDateOnly,
  asEnum,
  asInt,
  asTime,
  assertReservationWindow,
  optEnum,
  prettyDate,
  reqStr,
} from "../utils/validate";

const router = Router();

const ALL_STATUSES: ReservationStatus[] = [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "CANCELLED",
  "EXPIRED",
  "COMPLETED",
];
const DECISIONS = ["approve", "reject"] as const;

function parseId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) throw new ApiError(400, "Invalid id");
  return id;
}

const itemWithCategory = { item: { include: { category: true } } } as const;

// ---------------------------------------------------------------------------
// CREATE - eligible signed-in borrowers receive an automatic approval
// ---------------------------------------------------------------------------
router.post(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = req.user!;
    await assertBorrowable(user);

    const b = (req.body ?? {}) as Record<string, unknown>;

    // --- field-level validation (type, format, range) ---
    const itemId = asInt(b.itemId, "Equipment", { min: 1 })!;
    const quantity = asInt(b.quantity, "Quantity", { min: 1, max: 500, required: false }) ?? 1;
    const pickupDate = asDateOnly(b.reservationDate, "Reservation date");
    const pickupTime = asTime(b.pickupTime, "Pickup time");
    const returnDay = asDateOnly(b.returnDate, "Return date");
    const purpose = reqStr(b.purpose, "Purpose", { min: 5, max: 300 });

    // Shared calendar rules (past dates, ordering, sane horizon) + the
    // end-of-day normalization the database stores.
    const returnDate = assertReservationWindow(pickupDate, returnDay);

    const created = await prisma.$transaction(async (tx) => {
      await lockItemForHold(tx, itemId);
      const item = await tx.item.findUnique({ where: { id: itemId } });
      if (!item) throw new ApiError(404, "Equipment not found");
      if (item.status !== "AVAILABLE") {
        throw new ApiError(409, "This item is not available for reservation");
      }
      if (quantity > item.totalQuantity) {
        throw new ApiError(409, `Only ${item.totalQuantity} unit(s) of this item exist`);
      }

      await assertSlotFree(item, pickupDate, returnDate, quantity, { client: tx });
      return tx.reservation.create({
        data: {
          userId: user.id,
          itemId,
          quantity,
          reservationDate: pickupDate,
          pickupTime,
          returnDate,
          purpose,
          status: "APPROVED",
        },
        include: itemWithCategory,
      });
    });
    await sendMail(
      user.email,
      "Your equipment reservation was automatically approved",
      `Dear ${user.name},\n\nYour reservation for "${created.item.name}" x${created.quantity} on ${prettyDate(created.reservationDate)} was approved based on account eligibility and availability. At pickup, generate a one-time code from My Reservations and present your school ID to the equipment desk.\n\nEquipment Desk`,
    );
    res.status(201).json(created);
  }),
);

// ---------------------------------------------------------------------------
// LIST - the signed-in borrower's own reservations
// ---------------------------------------------------------------------------
router.get(
  "/mine",
  requireAuth,
  asyncHandler(async (req, res) => {
    const reservations = await prisma.reservation.findMany({
      where: { userId: req.user!.id },
      include: itemWithCategory,
      orderBy: { createdAt: "desc" },
    });
    res.json(reservations);
  }),
);

// ---------------------------------------------------------------------------
// LIST - admin, with search + status filter
// ---------------------------------------------------------------------------
router.get(
  "/",
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { q, status, userId } = req.query as Record<string, string | undefined>;

    const where: Prisma.ReservationWhereInput = {};
    const statusFilter = optEnum(status, "Status", ALL_STATUSES);
    if (statusFilter) where.status = statusFilter;

    const uid = asInt(userId, "User id", { min: 1, required: false });
    if (uid) where.userId = uid;

    if (q) {
      // Prisma binds these as query parameters - no string concatenation.
      const needle = reqStr(q, "Search", { min: 1, max: 100 });
      where.OR = [
        { purpose: { contains: needle, mode: "insensitive" } },
        { item: { name: { contains: needle, mode: "insensitive" } } },
        { item: { code: { contains: needle, mode: "insensitive" } } },
        { user: { name: { contains: needle, mode: "insensitive" } } },
        { user: { email: { contains: needle, mode: "insensitive" } } },
      ];
    }

    const reservations = await prisma.reservation.findMany({
      where,
      include: { ...itemWithCategory, user: true, decidedBy: true },
      orderBy: { createdAt: "desc" },
    });

    res.json(
      reservations.map(({ user, decidedBy, ...r }) => ({
        ...r,
        user: sanitizeUser(user),
        decidedBy: decidedBy ? sanitizeUser(decidedBy) : null,
      })),
    );
  }),
);

// ---------------------------------------------------------------------------
// CANCEL - borrower withdraws their own uncollected reservation
// ---------------------------------------------------------------------------
router.patch(
  "/:id/cancel",
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const existing = await prisma.reservation.findUnique({ where: { id } });

    // Ownership + existence are checked together so a stranger cannot probe
    // which reservation ids belong to other people by reading the status code.
    if (!existing || existing.userId !== req.user!.id) {
      throw new ApiError(404, "Reservation not found");
    }
    const updated = await prisma.$transaction(async (tx) => {
      await lockItemForHold(tx, existing.itemId);
      const current = await tx.reservation.findUnique({ where: { id } });
      if (!current || current.userId !== req.user!.id) {
        throw new ApiError(404, "Reservation not found");
      }
      if (current.status !== "PENDING" && current.status !== "APPROVED") {
        throw new ApiError(409, "Only uncollected reservations can be cancelled");
      }

      const remarks = current.remarks
        ? `${current.remarks} | Cancelled by borrower`
        : "Cancelled by borrower";
      const updated = await tx.reservation.update({
        where: { id },
        data: { status: "CANCELLED", remarks },
        include: itemWithCategory,
      });
      await tx.deskCode.updateMany({
        where: {
          reservationId: id,
          action: DeskCodeAction.CHECKOUT,
          usedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
      return updated;
    });

    // The slot is free again - offer it to the next person waiting for it.
    await releaseSlot(existing.itemId);

    res.json(updated);
  }),
);

// ---------------------------------------------------------------------------
// DECIDE - admin approve or reject (conflict is re-checked on approve)
// ---------------------------------------------------------------------------
router.patch(
  "/:id/decide",
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const action = asEnum(body.action, "Action", DECISIONS);
    const cleanRemarks = body.remarks ? reqStr(body.remarks, "Remarks", { max: 300 }) : null;

    const request = await prisma.reservation.findUnique({ where: { id } });
    if (!request) throw new ApiError(404, "Reservation not found");
    const decision = await prisma.$transaction(async (tx) => {
      await lockItemForHold(tx, request.itemId);
      const cutoff = pendingHoldCutoff();
      const reservation = await tx.reservation.findUnique({
        where: { id },
        include: {
          user: { select: { id: true, name: true, email: true } },
          item: true,
        },
      });
      if (!reservation) throw new ApiError(404, "Reservation not found");
      if (reservation.status !== "PENDING") {
        throw new ApiError(409, "Only pending reservations can be decided");
      }

      if (reservation.createdAt <= cutoff) {
        await tx.reservation.updateMany({
          where: { id, status: "PENDING", createdAt: { lte: cutoff } },
          data: {
            status: "EXPIRED",
            remarks: "Automatically expired after three days without a decision.",
          },
        });
        return { expired: true as const, reservation };
      }

      if (action === "approve") {
        const item = await tx.item.findUnique({
          where: { id: reservation.itemId },
        });
        if (!item) throw new ApiError(404, "Equipment not found");
        if (item.status !== "AVAILABLE") {
          throw new ApiError(
            409,
            "This item is no longer available for reservation (maintenance or retired)",
          );
        }
        await assertSlotFree(
          item,
          reservation.reservationDate,
          reservation.returnDate,
          reservation.quantity,
          { client: tx, excludeReservationId: reservation.id },
        );
      }

      const status: ReservationStatus =
        action === "approve" ? "APPROVED" : "REJECTED";
      const changed = await tx.reservation.updateMany({
        where: { id, status: "PENDING", createdAt: { gt: cutoff } },
        data: {
          status,
          decidedById: req.user!.id,
          remarks: cleanRemarks ?? reservation.remarks,
        },
      });
      if (changed.count !== 1)
        throw new ApiError(409, "This reservation can no longer be decided");

      const updated = await tx.reservation.findUniqueOrThrow({
        where: { id },
        include: { ...itemWithCategory, user: true, decidedBy: true },
      });
      return { expired: false as const, reservation: updated };
    });

    if (decision.expired) {
      await releaseSlot(request.itemId);
      throw new ApiError(
        409,
        "This pending reservation expired after three days and can no longer be approved.",
      );
    }

    const reservation = decision.reservation;
    const status = reservation.status;
    await sendMail(
      reservation.user.email,
      action === "approve"
        ? "Your equipment reservation was approved"
        : "Your equipment reservation was rejected",
      `Dear ${reservation.user.name},\n\nYour reservation for "${reservation.item.name}" x${reservation.quantity} on ${prettyDate(reservation.reservationDate)} has been ${status.toLowerCase()}.${
        cleanRemarks ? `\n\nRemarks from the equipment desk: ${cleanRemarks}` : ""
      }${action === "approve" ? "\n\nPlease collect it from the equipment desk at your reserved time." : ""}\n\nEquipment Desk`,
    );

    // A rejection frees the window it was asking for; approval is net-zero
    // (it moves into a holding status), so only reject passes the slot on.
    if (action === "reject") await releaseSlot(reservation.itemId);

    const { user, decidedBy, ...rest } = reservation;
    res.json({
      ...rest,
      user: sanitizeUser(user),
      decidedBy: decidedBy ? sanitizeUser(decidedBy) : null,
    });
  }),
);

// ---------------------------------------------------------------------------
// PICK UP - one click converts an approved reservation into a real Loan
// ---------------------------------------------------------------------------
router.patch(
  "/:id/pickup",
  requireAuth,
  requireAdmin,
  deskCodeVerificationLimiter,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { code, identityConfirmed } = (req.body ?? {}) as Record<string, unknown>;
    const existing = await prisma.reservation.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, "Reservation not found");
    if (identityConfirmed !== true) {
      throw new ApiError(400, "Confirm that the borrower's school ID matches the reservation");
    }

    const result = await prisma.$transaction(async (tx) => {
      await lockItemForHold(tx, existing.itemId);
      const reservation = await tx.reservation.findUnique({
        where: { id },
        include: { user: true, item: true },
      });
      if (!reservation) throw new ApiError(404, "Reservation not found");
      if (reservation.status !== "APPROVED") {
        throw new ApiError(409, "Only approved reservations can be checked out");
      }
      if (reservation.item.status !== "AVAILABLE") {
        throw new ApiError(409, "This item cannot be checked out (maintenance or retired)");
      }
      await consumeDeskCode(tx, {
        userId: reservation.userId,
        processedById: req.user!.id,
        action: DeskCodeAction.CHECKOUT,
        target: { reservationId: id },
        code,
        identityConfirmed,
      });
      await assertSlotFree(
        reservation.item,
        reservation.reservationDate,
        reservation.returnDate,
        reservation.quantity,
        { client: tx, excludeReservationId: reservation.id },
      );

      const claimed = await tx.reservation.updateMany({
        where: { id, status: "APPROVED" },
        data: { status: "COMPLETED" },
      });
      if (claimed.count !== 1)
        throw new ApiError(409, "This reservation has already been checked out");

      // Guarded decrement: the WHERE clause makes this atomic, so two
      // simultaneous checkouts can never drive availableQuantity negative.
      const decremented = await tx.item.updateMany({
        where: {
          id: reservation.itemId,
          availableQuantity: { gte: reservation.quantity },
        },
        data: { availableQuantity: { decrement: reservation.quantity } },
      });
      if (decremented.count === 0) {
        throw new ApiError(409, "Not enough stock available to check out this reservation");
      }

      const loan = await tx.loan.create({
        data: {
          userId: reservation.userId,
          itemId: reservation.itemId,
          quantity: reservation.quantity,
          purpose: reservation.purpose,
          dateNeeded: reservation.reservationDate,
          returnDate: reservation.returnDate,
          status: "BORROWED",
          remarks: reservation.remarks,
          decidedById: req.user!.id,
          borrowedAt: new Date(),
        },
      });

      const updated = await tx.reservation.update({
        where: { id },
        data: {
          loanId: loan.id,
          pickedUpAt: new Date(),
          decidedById: reservation.decidedById ?? req.user!.id,
        },
        include: itemWithCategory,
      });

      return {
        loan,
        reservation: updated,
        user: reservation.user,
        item: reservation.item,
      };
    });

    await sendMail(
      result.user.email,
      "Equipment collected",
      `Dear ${result.user.name},\n\n"${result.item.name}" x${result.reservation.quantity} has been issued to you. It is due back on ${prettyDate(result.loan.returnDate)}.\n\nEquipment Desk`,
    );

    res.json({ loan: result.loan, reservation: result.reservation });
  }),
);

export default router;
export { ALL_STATUSES as RESERVATION_STATUSES };
// Re-exported so existing consumers keep working now that the engine lives
// in services/hold.ts (shared with the waitlist service).
export { nextAvailableDate, measureHold } from "../services/hold";
export type { Hold } from "../services/hold";
