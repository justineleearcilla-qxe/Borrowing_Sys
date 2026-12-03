import { Prisma, ReservationStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { ApiError } from "../utils/http";
import {
  endOfDay,
  prettyDate,
  startOfDay,
} from "../utils/validate";

const DAY_MS = 24 * 60 * 60 * 1000;
export const PENDING_HOLD_DAYS = 3;
export const PENDING_HOLD_MS = PENDING_HOLD_DAYS * DAY_MS;

type HoldReader = Pick<
  Prisma.TransactionClient,
  "loan" | "reservation" | "waitlistEntry"
>;

export interface HoldOptions {
  excludeLoanId?: number;
  excludeReservationId?: number;
  excludeWaitlistId?: number;
  client?: HoldReader;
  now?: Date;
}

/** Serialize all capacity-changing writes for one item on its database row. */
export async function lockItemForHold(
  tx: Prisma.TransactionClient,
  itemId: number,
): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "Item" WHERE "id" = ${itemId} FOR UPDATE`;
}

export function pendingHoldCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - PENDING_HOLD_MS);
}

/**
 * The shared conflict engine: who is holding what over the requested date
 * window. Pending requests stop holding capacity exactly three days after
 * submission; approved and active loans continue to hold their date window.
 */
const HOLDING_RESERVATIONS: ReservationStatus[] = ["APPROVED"];

/** A single unit's contribution to an occupied date range. */
export interface HoldRecord {
  quantity: number;
  returnDate: Date;
  returnKnown: boolean;
}

export interface Hold {
  records: HoldRecord[];
  units: number;
}

/**
 * How many units are already spoken for over the requested date window,
 * split into overlapping reservations, loans and active waitlist offers.
 */
export async function measureHold(
  itemId: number,
  start: Date,
  end: Date,
  options: HoldOptions = {},
): Promise<Hold> {
  const client = options.client ?? prisma;
  const now = options.now ?? new Date();
  const pendingCutoff = pendingHoldCutoff(now);
  const [reservations, loans, offers] = await Promise.all([
    client.reservation.findMany({
      where: {
        itemId,
        OR: [
          { status: { in: HOLDING_RESERVATIONS } },
          { status: "PENDING", createdAt: { gt: pendingCutoff } },
        ],
        ...(options.excludeReservationId
          ? { id: { not: options.excludeReservationId } }
          : {}),
        reservationDate: { lt: end },
        returnDate: { gte: start },
      },
      select: { quantity: true, returnDate: true },
    }),
    client.loan.findMany({
      where: {
        itemId,
        OR: [
          {
            status: "APPROVED",
            dateNeeded: { lt: end },
            returnDate: { gte: start },
          },
          {
            status: "PENDING",
            createdAt: { gt: pendingCutoff },
            dateNeeded: { lt: end },
            returnDate: { gte: start },
          },
          { status: "BORROWED", returnDate: { gte: start } },
          { status: "OVERDUE" },
          { status: "BORROWED", returnDate: { lte: now } },
        ],
        ...(options.excludeLoanId ? { id: { not: options.excludeLoanId } } : {}),
      },
      select: { quantity: true, returnDate: true, status: true },
    }),
    client.waitlistEntry.findMany({
      where: {
        itemId,
        status: "OFFERED",
        offerExpiresAt: { gt: now },
        ...(options.excludeWaitlistId
          ? { id: { not: options.excludeWaitlistId } }
          : {}),
        wantedDate: { lt: end },
        wantedReturn: { gte: start },
      },
      select: { quantity: true, wantedReturn: true },
    }),
  ]);

  const records: HoldRecord[] = [
    ...reservations.map((r) => ({
      quantity: r.quantity,
      returnDate: r.returnDate,
      returnKnown: true,
    })),
    ...loans.map((l) => ({
      quantity: l.quantity,
      returnDate: l.returnDate,
      returnKnown:
        l.status !== "OVERDUE" && l.returnDate.getTime() > now.getTime(),
    })),
    ...offers.map((o) => ({
      quantity: o.quantity,
      returnDate: o.wantedReturn,
      returnKnown: true,
    })),
  ];
  return { records, units: records.reduce((sum, r) => sum + r.quantity, 0) };
}

/**
 * Earliest date on which `needed` units would actually be free again.
 *
 * Walk the overlapping records in return-date order and count units coming
 * back, stopping as soon as the shortfall is covered. Returns the day after
 * those units are due back.
 */
export function nextAvailableDate(hold: Hold, total: number, needed: number): Date | null {
  const surplus = hold.units + needed - total;
  if (surplus <= 0) return null;
  const sorted = hold.records
    .filter((record) => record.returnKnown)
    .sort(
      (a, b) => a.returnDate.getTime() - b.returnDate.getTime(),
    );
  if (sorted.length === 0) return null;
  let freed = 0;
  for (const rec of sorted) {
    freed += rec.quantity;
    if (freed >= surplus) return new Date(startOfDay(rec.returnDate).getTime() + DAY_MS);
  }
  return null;
}

/**
 * Throws 409 when the requested window would over-book the item.
 *
 * Exclusions are used while deciding or claiming a hold so it is not counted
 * against itself.
 */
export async function assertSlotFree(
  item: { id: number; name: string; totalQuantity: number },
  start: Date,
  end: Date,
  quantity: number,
  options: HoldOptions = {},
): Promise<void> {
  const hold = await measureHold(
    item.id,
    startOfDay(start),
    endOfDay(end),
    options,
  );
  if (hold.units + quantity > item.totalQuantity) {
    const next = nextAvailableDate(hold, item.totalQuantity, quantity);
    const available = Math.max(0, item.totalQuantity - hold.units);
    const hint = next
      ? ` Next available date: ${prettyDate(next)}.`
      : " Please try different dates.";
    throw new ApiError(
      409,
      `Only ${available} unit(s) are available for the requested dates.${hint}`,
    );
  }
}
