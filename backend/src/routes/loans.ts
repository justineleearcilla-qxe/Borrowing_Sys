import { Router } from "express";
import { randomUUID } from "node:crypto";
import { DeskCodeAction, Prisma, RequestStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAuth, requireAdmin } from "../middleware/auth";
import { deskCodeVerificationLimiter } from "../middleware/deskCodeRateLimit";
import { runMaintenanceSweep } from "../services/cron";
import {
  applyCreditPenalty,
  assertBorrowable,
  CREDITS_PER_PENALTY_POINT,
} from "../services/credits";
import { consumeDeskCode } from "../services/deskCode";
import { schoolDateCutoff } from "../services/cron";
import {
  assertSlotFree,
  lockItemForHold,
  pendingHoldCutoff,
} from "../services/hold";
import { sendMail } from "../services/mailer";
import { releaseSlot } from "../services/waitlist";
import { ApiError, asyncHandler } from "../utils/http";
import { sanitizeUser } from "../utils/serialize";
import { asAnyDate, asInt, reqStr } from "../utils/validate";

const router = Router();

/** Upper bound on a single cart checkout, to keep one request bounded. */
const MAX_BATCH_ITEMS = 25;

function parseId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) throw new ApiError(400, "Invalid id");
  return id;
}

router.post(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = req.user!;
    await assertBorrowable(user);

    const { itemId, quantity, purpose, dateNeeded, returnDate } = (req.body ??
      {}) as Record<string, unknown>;

    // Typed + range-checked up front. `Number("abc")` used to reach here as
    // NaN and later hit Prisma with a malformed id => HTTP 500.
    const requestedItemId = asInt(itemId, "Equipment", { min: 1 })!;
    const qty = asInt(quantity, "Quantity", { min: 1, max: 500 })!;
    const cleanPurpose = reqStr(purpose, "Purpose", { min: 5, max: 300 });

    const needed = asAnyDate(dateNeeded, "Date needed");
    const ret = asAnyDate(returnDate, "Return date");
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (needed < today)
      throw new ApiError(400, "Date needed cannot be in the past");
    if (ret <= needed)
      throw new ApiError(400, "Return date must be after the date needed");

    const loan = await prisma.$transaction(async (tx) => {
      await lockItemForHold(tx, requestedItemId);
      const item = await tx.item.findUnique({
        where: { id: requestedItemId },
      });
      if (!item) throw new ApiError(404, "Item not found");
      if (item.status !== "AVAILABLE")
        throw new ApiError(409, "This item is not available for borrowing");

      await assertSlotFree(item, needed, ret, qty, { client: tx });
      return tx.loan.create({
        data: {
          userId: user.id,
          itemId: item.id,
          quantity: qty,
          purpose: cleanPurpose,
          dateNeeded: needed,
          returnDate: ret,
          status: "APPROVED",
        },
        include: { item: { include: { category: true } } },
      });
    });
    await sendMail(
      user.email,
      "Your equipment request was automatically approved",
      `Dear ${user.name},\n\nYour request for "${loan.item.name}" x${loan.quantity} has been approved based on account eligibility and availability. At pickup, generate a one-time code from My Loans and present your school ID to the equipment desk.\n\nEquipment Desk`,
    );
    res.status(201).json(loan);
  }),
);

// ---------------------------------------------------------------------------
// BATCH - one cart checkout: many items, one shared purpose + window.
// Creates one APPROVED Loan per item, stitched together by a shared batchId so
// the group can be recognised later. All-or-nothing: if any line fails
// validation the whole submission is rejected and nothing is written.
// ---------------------------------------------------------------------------
router.post(
  "/batch",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = req.user!;
    await assertBorrowable(user);

    const { items, purpose, dateNeeded, returnDate } = (req.body ??
      {}) as Record<string, unknown>;

    if (!Array.isArray(items) || items.length === 0)
      throw new ApiError(400, "Add at least one item to your cart");
    if (items.length > MAX_BATCH_ITEMS)
      throw new ApiError(400, `A cart can hold at most ${MAX_BATCH_ITEMS} items`);

    const cleanPurpose = reqStr(purpose, "Purpose", { min: 5, max: 300 });
    const needed = asAnyDate(dateNeeded, "Date needed");
    const ret = asAnyDate(returnDate, "Return date");
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (needed < today)
      throw new ApiError(400, "Date needed cannot be in the past");
    if (ret <= needed)
      throw new ApiError(400, "Return date must be after the date needed");

    // Merge repeated items into one line so a double-add can't slip two rows
    // past the availability check independently.
    const wanted = new Map<number, number>();
    items.forEach((raw, i) => {
      const entry = (raw ?? {}) as Record<string, unknown>;
      const itemId = asInt(entry.itemId, `Cart item ${i + 1}`, { min: 1 })!;
      const qty = asInt(entry.quantity, `Cart item ${i + 1} quantity`, {
        min: 1,
        max: 500,
      })!;
      wanted.set(itemId, (wanted.get(itemId) ?? 0) + qty);
    });

    const ids = [...wanted.keys()];
    const batchId = randomUUID();
    const loans = await prisma.$transaction(async (tx) => {
      for (const id of [...ids].sort((a, b) => a - b)) {
        await lockItemForHold(tx, id);
      }

      const found = await tx.item.findMany({ where: { id: { in: ids } } });
      const byId = new Map(found.map((it) => [it.id, it]));
      for (const [id, qty] of wanted) {
        const item = byId.get(id);
        if (!item) throw new ApiError(404, `Equipment #${id} was not found`);
        if (item.status !== "AVAILABLE")
          throw new ApiError(
            409,
            `"${item.name}" is not available for borrowing`,
          );
        await assertSlotFree(item, needed, ret, qty, { client: tx });
      }

      const created = [];
      for (const id of ids) {
        created.push(
          await tx.loan.create({
            data: {
              userId: user.id,
              itemId: id,
              quantity: wanted.get(id)!,
              purpose: cleanPurpose,
              dateNeeded: needed,
              returnDate: ret,
              batchId,
              status: "APPROVED",
            },
            include: { item: { include: { category: true } } },
          }),
        );
      }
      return created;
    });

    await sendMail(
      user.email,
      "Your equipment requests were automatically approved",
      `Dear ${user.name},\n\nYour ${loans.length} equipment request(s) were approved based on account eligibility and availability:\n${loans.map((loan) => `- ${loan.item.name} x${loan.quantity}`).join("\n")}\n\nAt pickup, generate a one-time code for each request from My Loans and present your school ID to the equipment desk.\n\nEquipment Desk`,
    );
    res.status(201).json({ batchId, count: loans.length, loans });
  }),
);

router.get(
  "/mine",
  requireAuth,
  asyncHandler(async (req, res) => {
    const loans = await prisma.loan.findMany({
      where: { userId: req.user!.id },
      include: { item: { include: { category: true } } },
      orderBy: { createdAt: "desc" },
    });
    res.json(loans);
  }),
);

router.get(
  "/",
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { status, q } = req.query as Record<string, string | undefined>;
    const where: Prisma.LoanWhereInput = {};
    if (
      status &&
      [
        "PENDING",
        "APPROVED",
        "REJECTED",
        "BORROWED",
        "RETURNED",
        "OVERDUE",
        "EXPIRED",
      ].includes(status)
    ) {
      where.status = status as RequestStatus;
    }
    if (q) {
      const needle = reqStr(q, "Search", { min: 1, max: 100 });
      where.OR = [
        { purpose: { contains: needle, mode: "insensitive" } },
        { item: { name: { contains: needle, mode: "insensitive" } } },
        { item: { code: { contains: needle, mode: "insensitive" } } },
        { user: { name: { contains: needle, mode: "insensitive" } } },
        { user: { email: { contains: needle, mode: "insensitive" } } },
      ];
    }
    let loans = await prisma.loan.findMany({
      where,
      include: {
        user: true,
        item: { include: { category: true } },
        decidedBy: true,
      },
      orderBy: { createdAt: "desc" },
    });
    const overdueCounts = await prisma.loan.groupBy({
      by: ["userId"],
      where: { status: "OVERDUE" },
      _count: { _all: true },
    });
    const overdueByUser = new Map(
      overdueCounts.map((row) => [row.userId, row._count._all]),
    );
    if ((status ?? "PENDING") === "PENDING") loans = loans.slice().reverse();
    res.json(
      loans.map(({ user, decidedBy, ...l }) => ({
        ...l,
        user: {
          ...sanitizeUser(user),
          overdueLoanCount: overdueByUser.get(user.id) ?? 0,
        },
        decidedBy: decidedBy ? sanitizeUser(decidedBy) : null,
      })),
    );
  }),
);

router.delete(
  "/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const loan = await prisma.loan.findUnique({ where: { id } });
    if (!loan || loan.userId !== req.user!.id)
      throw new ApiError(404, "Request not found");
    const updated = await prisma.$transaction(async (tx) => {
      await lockItemForHold(tx, loan.itemId);
      const current = await tx.loan.findUnique({ where: { id } });
      if (!current || current.userId !== req.user!.id)
        throw new ApiError(404, "Request not found");
      if (current.status !== "PENDING" && current.status !== "APPROVED")
        throw new ApiError(409, "Only uncollected requests can be cancelled");
      const updated = await tx.loan.update({
        where: { id },
        data: {
          status: "REJECTED",
          remarks: `${current.remarks ? current.remarks + " | " : ""}Cancelled by borrower`,
        },
        include: { item: { include: { category: true } } },
      });
      await tx.deskCode.updateMany({
        where: {
          loanId: id,
          action: DeskCodeAction.CHECKOUT,
          usedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
      return updated;
    });
    await releaseSlot(loan.itemId);
    res.json(updated);
  }),
);

router.patch(
  "/:id/decide",
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { action, remarks } = (req.body ?? {}) as Record<string, unknown>;
    if (action !== "approve" && action !== "reject")
      throw new ApiError(400, 'Action must be "approve" or "reject"');
    // Remarks are free text stored in the DB and mailed back to the borrower,
    // so cap the length and normalise whitespace before either happens.
    const cleanRemarks =
      remarks === undefined || remarks === null || remarks === ""
        ? null
        : reqStr(remarks, "Remarks", { min: 1, max: 300 });

    const request = await prisma.loan.findUnique({ where: { id } });
    if (!request) throw new ApiError(404, "Request not found");
    const decision = await prisma.$transaction(async (tx) => {
      await lockItemForHold(tx, request.itemId);
      const cutoff = pendingHoldCutoff();
      const loan = await tx.loan.findUnique({
        where: { id },
        include: { user: true, item: true },
      });
      if (!loan) throw new ApiError(404, "Request not found");
      if (loan.status !== "PENDING")
        throw new ApiError(409, "Only pending requests can be decided");

      if (loan.createdAt <= cutoff) {
        await tx.loan.updateMany({
          where: {
            id,
            status: "PENDING",
            createdAt: { lte: cutoff },
          },
          data: {
            status: "EXPIRED",
            remarks: "Automatically expired after three days without a decision.",
          },
        });
        return { expired: true as const, loan };
      }

      const status: RequestStatus =
        action === "approve" ? "APPROVED" : "REJECTED";
      if (action === "approve") {
        const fresh = await tx.item.findUnique({
          where: { id: loan.itemId },
        });
        if (!fresh || fresh.status !== "AVAILABLE")
          throw new ApiError(
            409,
            "This item is no longer available. Consider rejecting the request with a remark.",
          );
        await assertSlotFree(
          fresh,
          loan.dateNeeded,
          loan.returnDate,
          loan.quantity,
          { client: tx, excludeLoanId: loan.id },
        );
      }

      const changed = await tx.loan.updateMany({
        where: { id, status: "PENDING", createdAt: { gt: cutoff } },
        data: {
          status,
          decidedById: req.user!.id,
          remarks: cleanRemarks ?? loan.remarks,
        },
      });
      if (changed.count !== 1)
        throw new ApiError(409, "This request can no longer be decided");

      const updated = await tx.loan.findUniqueOrThrow({
        where: { id },
        include: { item: { include: { category: true } }, user: true },
      });
      return { expired: false as const, loan: updated };
    });

    if (decision.expired) {
      await releaseSlot(request.itemId);
      throw new ApiError(
        409,
        "This pending request expired after three days and can no longer be approved.",
      );
    }

    const updated = decision.loan;
    const status = updated.status;
    if (action === "reject") await releaseSlot(request.itemId);
    await sendMail(
      updated.user.email,
      action === "approve"
        ? "Your equipment request was approved"
        : "Your equipment request was rejected",
      `Dear ${updated.user.name},\n\nYour request for "${updated.item.name}" x${updated.quantity} has been ${status.toLowerCase()}.${
        cleanRemarks
          ? `\n\nRemarks from the equipment desk: ${cleanRemarks}`
          : ""
      }\n\nEquipment Desk`,
    );

    const { user, ...rest } = updated;
    res.json({ ...rest, user: sanitizeUser(user) });
  }),
);

router.patch(
  "/:id/checkout",
  requireAuth,
  requireAdmin,
  deskCodeVerificationLimiter,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { code, identityConfirmed } = (req.body ?? {}) as Record<string, unknown>;
    const loan = await prisma.loan.findUnique({ where: { id } });
    if (!loan) throw new ApiError(404, "Request not found");
    if (loan.status !== "APPROVED")
      throw new ApiError(409, "Only approved requests can be checked out");
    if (identityConfirmed !== true) {
      throw new ApiError(400, "Confirm that the borrower's school ID matches the request");
    }

    const result = await prisma.$transaction(async (tx) => {
      await lockItemForHold(tx, loan.itemId);
      const current = await tx.loan.findUnique({ where: { id } });
      if (!current) throw new ApiError(404, "Request not found");
      if (current.status !== "APPROVED")
        throw new ApiError(409, "Only approved requests can be checked out");
      await consumeDeskCode(tx, {
        userId: current.userId,
        processedById: req.user!.id,
        action: DeskCodeAction.CHECKOUT,
        target: { loanId: id },
        code,
        identityConfirmed,
      });
      const claimed = await tx.loan.updateMany({
        where: { id, status: "APPROVED" },
        data: { status: "BORROWED", borrowedAt: new Date() },
      });
      if (claimed.count !== 1)
        throw new ApiError(409, "This request has already been checked out");
      const decremented = await tx.item.updateMany({
        where: { id: loan.itemId, availableQuantity: { gte: loan.quantity } },
        data: { availableQuantity: { decrement: loan.quantity } },
      });
      if (decremented.count === 0)
        throw new ApiError(
          409,
          "Not enough stock available to check out this loan",
        );
      return tx.loan.findUniqueOrThrow({ where: { id } });
    });

    res.json(result);
  }),
);

router.patch(
  "/:id/return",
  requireAuth,
  requireAdmin,
  deskCodeVerificationLimiter,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { code, outcome, note, identityConfirmed, conditionConfirmed } =
      (req.body ?? {}) as Record<string, unknown>;
    let finalOutcome: "OK" | "DAMAGED" | "LOST" = "OK";
    if (outcome !== undefined) {
      if (outcome !== "OK" && outcome !== "DAMAGED" && outcome !== "LOST") {
        throw new ApiError(400, 'Outcome must be "OK", "DAMAGED", or "LOST"');
      }
      finalOutcome = outcome;
    }
    const cleanNote =
      note === undefined || note === null || note === ""
        ? null
        : reqStr(note, "Note", { min: 1, max: 300 });
    if (identityConfirmed !== true) {
      throw new ApiError(400, "Confirm that the borrower's school ID matches the loan");
    }
    if (conditionConfirmed !== true) {
      throw new ApiError(400, "Confirm that the returned equipment and its condition were checked");
    }

    const loan = await prisma.loan.findUnique({
      where: { id },
      include: { item: true },
    });
    if (!loan) throw new ApiError(404, "Loan not found");
    if (loan.status !== "BORROWED" && loan.status !== "OVERDUE") {
      throw new ApiError(409, "Only borrowed or overdue loans can be returned");
    }

    const result = await prisma.$transaction(async (tx) => {
      await lockItemForHold(tx, loan.itemId);
      const current = await tx.loan.findUnique({ where: { id } });
      if (!current) throw new ApiError(404, "Loan not found");
      if (current.status !== "BORROWED" && current.status !== "OVERDUE")
        throw new ApiError(409, "Only borrowed or overdue loans can be returned");
      await consumeDeskCode(tx, {
        userId: current.userId,
        processedById: req.user!.id,
        action: DeskCodeAction.RETURN,
        target: { loanId: id },
        code,
        identityConfirmed,
        conditionConfirmed,
      });

      const returnedAt = new Date();
      const lateReturn =
        current.status === "BORROWED" &&
        current.returnDate < schoolDateCutoff(returnedAt);
      const remarks = cleanNote
        ? `${current.remarks ? current.remarks + " | " : ""}Return note (${finalOutcome}): ${cleanNote}`
        : current.remarks;
      const changed = await tx.loan.updateMany({
        where: { id, status: { in: ["BORROWED", "OVERDUE"] } },
        data: {
          status: "RETURNED",
          returnedAt,
          outcome: finalOutcome,
          remarks,
        },
      });
      if (changed.count !== 1)
        throw new ApiError(409, "This loan has already been returned");

      if (finalOutcome === "LOST") {
        await tx.item.update({
          where: { id: loan.itemId },
          data: { totalQuantity: { decrement: loan.quantity } },
        });
      } else {
        await tx.item.update({
          where: { id: loan.itemId },
          data: { availableQuantity: { increment: loan.quantity } },
        });
      }
      if (finalOutcome === "DAMAGED") {
        await tx.item.update({
          where: { id: loan.itemId },
          data: { condition: "DAMAGED" },
        });
      }

      const item = await tx.item.findUnique({ where: { id: current.itemId } });
      if (item) {
        if (item.availableQuantity > item.totalQuantity) {
          await tx.item.update({
            where: { id: item.id },
            data: { availableQuantity: item.totalQuantity },
          });
        }
        if (item.totalQuantity < 0) {
          await tx.item.update({
            where: { id: item.id },
            data: { totalQuantity: 0 },
          });
        }
      }

      const penalty = lateReturn
        ? await applyCreditPenalty(tx, {
            userId: current.userId,
            loanId: current.id,
            reason: "OVERDUE_RETURN",
          })
        : null;
      const updatedLoan = await tx.loan.findUniqueOrThrow({ where: { id } });
      return { loan: updatedLoan, penalty };
    });

    // The unit is back - anyone waiting for a window on it can be offered.
    await releaseSlot(loan.itemId);
    if (result.penalty) {
      await sendMail(
        result.penalty.user.email,
        "Late equipment return notice",
        `Dear ${result.penalty.user.name},\n\nThe return for "${loan.item.name}" (${loan.item.code}) was recorded after its due date. ${result.penalty.points} penalty points were added (${result.penalty.points * CREDITS_PER_PENALTY_POINT} credits). Your current penalty-point total is ${result.penalty.user.penaltyPoints}.${result.penalty.newlyBlacklisted ? "\n\nYour borrowing privileges have been suspended after reaching the blacklist threshold. Contact the equipment office to appeal." : ""}\n\nEquipment Desk`,
      );
    }

    res.json(result.loan);
  }),
);

router.post(
  "/maintenance/run",
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const result = await runMaintenanceSweep();
    res.json(result);
  }),
);

export default router;
