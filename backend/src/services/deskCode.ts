import { createHmac, randomInt } from "node:crypto";
import { DeskCodeAction, Prisma } from "@prisma/client";
import { env } from "../config/env";
import { prisma } from "../lib/prisma";
import { lockItemForHold } from "./hold";
import { ApiError } from "../utils/http";

const CODE_TTL_MS = 5 * 60 * 1000;

type CodeTarget =
  | { loanId: number; reservationId?: never }
  | { reservationId: number; loanId?: never };

function hashCode(
  code: string,
  userId: number,
  action: DeskCodeAction,
  target: CodeTarget,
): string {
  const targetKey = "loanId" in target ? `loan:${target.loanId}` : `reservation:${target.reservationId}`;
  return createHmac("sha256", env.JWT_SECRET)
    .update(`${userId}:${action}:${targetKey}:${code}`)
    .digest("hex");
}

function parseCode(value: unknown): string {
  if (typeof value !== "string" || !/^\d{6}$/.test(value.trim())) {
    throw new ApiError(400, "Enter the six-digit desk code shown by the borrower");
  }
  return value.trim();
}

async function issueCode(
  userId: number,
  action: DeskCodeAction,
  target: CodeTarget,
): Promise<{ code: string; expiresAt: Date }> {
  return prisma.$transaction(async (tx) => {
    if ("loanId" in target) {
      const candidate = await tx.loan.findUnique({ where: { id: target.loanId } });
      if (!candidate || candidate.userId !== userId) {
        throw new ApiError(404, "Request not found");
      }
      await lockItemForHold(tx, candidate.itemId);
      await tx.$queryRaw`SELECT "id" FROM "Loan" WHERE "id" = ${target.loanId} FOR UPDATE`;
      const loan = await tx.loan.findUnique({ where: { id: target.loanId } });
      if (!loan || loan.userId !== userId) throw new ApiError(404, "Request not found");
      const allowed =
        action === "CHECKOUT"
          ? loan.status === "APPROVED"
          : loan.status === "BORROWED" || loan.status === "OVERDUE";
      if (!allowed) {
        throw new ApiError(
          409,
          action === "CHECKOUT"
            ? "Only approved requests can generate a pickup code"
            : "Only borrowed or overdue loans can generate a return code",
        );
      }
    } else {
      const candidate = await tx.reservation.findUnique({
        where: { id: target.reservationId },
      });
      if (!candidate || candidate.userId !== userId) {
        throw new ApiError(404, "Reservation not found");
      }
      await lockItemForHold(tx, candidate.itemId);
      await tx.$queryRaw`SELECT "id" FROM "Reservation" WHERE "id" = ${target.reservationId} FOR UPDATE`;
      const reservation = await tx.reservation.findUnique({
        where: { id: target.reservationId },
      });
      if (!reservation || reservation.userId !== userId) {
        throw new ApiError(404, "Reservation not found");
      }
      if (action !== "CHECKOUT" || reservation.status !== "APPROVED") {
        throw new ApiError(409, "Only approved reservations can generate a pickup code");
      }
    }

    const now = new Date();
    await tx.deskCode.updateMany({
      where: {
        userId,
        ...target,
        action,
        usedAt: null,
        revokedAt: null,
      },
      data: { revokedAt: now },
    });

    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
    await tx.deskCode.create({
      data: {
        userId,
        ...target,
        action,
        codeHash: hashCode(code, userId, action, target),
        expiresAt,
      },
    });
    return { code, expiresAt };
  });
}

export function issueLoanDeskCode(
  userId: number,
  loanId: number,
  action: DeskCodeAction,
): Promise<{ code: string; expiresAt: Date }> {
  return issueCode(userId, action, { loanId });
}

export function issueReservationDeskCode(
  userId: number,
  reservationId: number,
): Promise<{ code: string; expiresAt: Date }> {
  return issueCode(userId, "CHECKOUT", { reservationId });
}

export async function consumeDeskCode(
  tx: Prisma.TransactionClient,
  input: {
    userId: number;
    processedById: number;
    action: DeskCodeAction;
    target: CodeTarget;
    code: unknown;
    identityConfirmed: unknown;
    conditionConfirmed?: unknown;
  },
): Promise<void> {
  if (input.identityConfirmed !== true) {
    throw new ApiError(400, "Confirm that the borrower's school ID matches the request");
  }
  if (input.action === "RETURN" && input.conditionConfirmed !== true) {
    throw new ApiError(400, "Confirm that the returned equipment and its condition were checked");
  }

  const code = parseCode(input.code);
  const now = new Date();
  const record = await tx.deskCode.findFirst({
    where: {
      userId: input.userId,
      ...input.target,
      action: input.action,
      codeHash: hashCode(code, input.userId, input.action, input.target),
      expiresAt: { gt: now },
      usedAt: null,
      revokedAt: null,
    },
    select: { id: true },
  });
  if (!record) {
    throw new ApiError(409, "The desk code is invalid, expired, or already used");
  }

  const changed = await tx.deskCode.updateMany({
    where: {
      id: record.id,
      expiresAt: { gt: now },
      usedAt: null,
      revokedAt: null,
    },
    data: {
      usedAt: now,
      processedById: input.processedById,
      identityVerifiedAt: now,
      conditionVerifiedAt: input.action === "RETURN" ? now : null,
    },
  });
  if (changed.count !== 1) {
    throw new ApiError(409, "The desk code is invalid, expired, or already used");
  }
}