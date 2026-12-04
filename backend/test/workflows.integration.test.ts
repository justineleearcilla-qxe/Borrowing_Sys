import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, test } from "node:test";
import bcrypt from "bcryptjs";
import { env } from "../src/config/env";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";

const databaseHost = new URL(env.DATABASE_URL).hostname;
if (!["localhost", "127.0.0.1", "::1"].includes(databaseHost)) {
  throw new Error(
    "Workflow integration tests require a local PostgreSQL DATABASE_URL; refusing a remote database.",
  );
}

const server = createServer(createApp());
let baseUrl = "";
let userId: number | null = null;
let adminId: number | null = null;
let itemId: number | null = null;
let categoryId: number | null = null;
let waitlistId: number | null = null;
const loanIds: number[] = [];
const reservationIds: number[] = [];

function day(offset: number): string {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

async function request(
  method: string,
  path: string,
  token?: string,
  body?: unknown,
): Promise<{ status: number; data: Record<string, unknown> }> {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data: unknown = await response.json();
  assert.ok(data && typeof data === "object" && !Array.isArray(data));
  return { status: response.status, data: data as Record<string, unknown> };
}

test(
  "registration, automatic approvals, and one-time desk codes",
  { timeout: 45_000 },
  async () => {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    baseUrl = `http://127.0.0.1:${address.port}/api`;

    const stamp = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
    const email = `workflow-${stamp}${env.SCHOOL_EMAIL_DOMAIN}`;
    const password = "WorkflowTest123!";
    const registered = await request("POST", "/auth/register", undefined, {
      name: "Workflow Test Borrower",
      email,
      password,
    });
    assert.equal(registered.status, 201);
    const registeredUser = registered.data.user as Record<string, unknown>;
    assert.equal(registeredUser.status, "ACTIVE");
    assert.equal(registeredUser.role, "STUDENT");
    assert.equal("token" in registered.data, false);
    userId = registeredUser.id as number;

    const login = await request("POST", "/auth/login", undefined, { email, password });
    assert.equal(login.status, 200);
    const borrowerToken = login.data.token as string;

    const adminEmail = `workflow-admin-${stamp}${env.SCHOOL_EMAIL_DOMAIN}`;
    const admin = await prisma.user.create({
      data: {
        name: "Workflow Test Admin",
        email: adminEmail,
        passwordHash: await bcrypt.hash(password, 10),
        role: "ADMIN",
        status: "ACTIVE",
      },
    });
    adminId = admin.id;
    const adminLogin = await request("POST", "/auth/login", undefined, {
      email: adminEmail,
      password,
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token as string;

    const category = await prisma.category.create({
      data: {
        name: `Workflow ${stamp}`,
        slug: `workflow-${stamp}`,
        icon: "box",
      },
    });
    categoryId = category.id;
    const item = await prisma.item.create({
      data: {
        code: `WF-${stamp}`,
        name: `Workflow test item ${stamp}`,
        categoryId: category.id,
        totalQuantity: 1,
        availableQuantity: 1,
        lowStockThreshold: 1,
      },
    });
    itemId = item.id;

    const loanResponse = await request("POST", "/loans", borrowerToken, {
      itemId: item.id,
      quantity: 1,
      purpose: "Workflow integration test",
      dateNeeded: day(2),
      returnDate: day(4),
    });
    assert.equal(loanResponse.status, 201);
    assert.equal(loanResponse.data.status, "APPROVED");
    const loanId = loanResponse.data.id as number;
    loanIds.push(loanId);

    const conflict = await request("POST", "/loans", borrowerToken, {
      itemId: item.id,
      quantity: 1,
      purpose: "Overlapping workflow test",
      dateNeeded: day(2),
      returnDate: day(4),
    });
    assert.equal(conflict.status, 409);

    const secondLoanResponse = await request("POST", "/loans", borrowerToken, {
      itemId: item.id,
      quantity: 1,
      purpose: "Second workflow test",
      dateNeeded: day(7),
      returnDate: day(8),
    });
    assert.equal(secondLoanResponse.status, 201);
    assert.equal(secondLoanResponse.data.status, "APPROVED");
    const secondLoanId = secondLoanResponse.data.id as number;
    loanIds.push(secondLoanId);
    const secondLoanCode = await request(
      "POST",
      `/desk-codes/loans/${secondLoanId}/checkout`,
      borrowerToken,
    );
    assert.equal(secondLoanCode.status, 201);

    const reservationResponse = await request(
      "POST",
      "/reservations",
      borrowerToken,
      {
        itemId: item.id,
        quantity: 1,
        reservationDate: day(5),
        pickupTime: "09:00",
        returnDate: day(6),
        purpose: "Workflow reservation test",
      },
    );
    assert.equal(reservationResponse.status, 201);
    assert.equal(reservationResponse.data.status, "APPROVED");
    const reservationId = reservationResponse.data.id as number;
    reservationIds.push(reservationId);

    const cancellableReservationResponse = await request(
      "POST",
      "/reservations",
      borrowerToken,
      {
        itemId: item.id,
        quantity: 1,
        reservationDate: day(10),
        pickupTime: "09:00",
        returnDate: day(11),
        purpose: "Reservation cancellation test",
      },
    );
    assert.equal(cancellableReservationResponse.status, 201);
    const cancellableReservationId =
      cancellableReservationResponse.data.id as number;
    reservationIds.push(cancellableReservationId);
    const cancellableReservationCode = await request(
      "POST",
      `/desk-codes/reservations/${cancellableReservationId}/checkout`,
      borrowerToken,
    );
    assert.equal(cancellableReservationCode.status, 201);
    const reservationCancellation = await request(
      "PATCH",
      `/reservations/${cancellableReservationId}/cancel`,
      borrowerToken,
    );
    assert.equal(reservationCancellation.status, 200);
    assert.equal(reservationCancellation.data.status, "CANCELLED");
    const revokedReservationCode = await prisma.deskCode.findFirstOrThrow({
      where: {
        reservationId: cancellableReservationId,
        action: "CHECKOUT",
      },
    });
    assert.ok(revokedReservationCode.revokedAt);

    const loanCodeResponse = await request(
      "POST",
      `/desk-codes/loans/${loanId}/checkout`,
      borrowerToken,
    );
    assert.equal(loanCodeResponse.status, 201);
    const loanCode = loanCodeResponse.data.code as string;
    assert.match(loanCode, /^\d{6}$/);
    const storedPickupCode = await prisma.deskCode.findFirstOrThrow({
      where: { loanId, action: "CHECKOUT" },
    });
    assert.notEqual(storedPickupCode.codeHash, loanCode);

    const wrongTarget = await request(
      "PATCH",
      `/loans/${secondLoanId}/checkout`,
      adminToken,
      { code: loanCode, identityConfirmed: true },
    );
    assert.equal(wrongTarget.status, 409);

    const missingIdentity = await request(
      "PATCH",
      `/loans/${loanId}/checkout`,
      adminToken,
      { code: loanCode, identityConfirmed: false },
    );
    assert.equal(missingIdentity.status, 400);

    const cancelled = await request(
      "DELETE",
      `/loans/${secondLoanId}`,
      borrowerToken,
    );
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.data.status, "REJECTED");
    const revokedPickupCode = await prisma.deskCode.findFirstOrThrow({
      where: { loanId: secondLoanId, action: "CHECKOUT" },
    });
    assert.ok(revokedPickupCode.revokedAt);

    const checkout = await request(
      "PATCH",
      `/loans/${loanId}/checkout`,
      adminToken,
      { code: loanCode, identityConfirmed: true },
    );
    assert.equal(checkout.status, 200);
    assert.equal(checkout.data.status, "BORROWED");

    const replay = await request(
      "PATCH",
      `/loans/${loanId}/checkout`,
      adminToken,
      { code: loanCode, identityConfirmed: true },
    );
    assert.equal(replay.status, 409);

    const expiredCodeResponse = await request(
      "POST",
      `/desk-codes/loans/${loanId}/return`,
      borrowerToken,
    );
    assert.equal(expiredCodeResponse.status, 201);
    const expiredCode = expiredCodeResponse.data.code as string;
    await prisma.deskCode.updateMany({
      where: { loanId, action: "RETURN", usedAt: null, revokedAt: null },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expiredReturn = await request(
      "PATCH",
      `/loans/${loanId}/return`,
      adminToken,
      {
        code: expiredCode,
        outcome: "OK",
        identityConfirmed: true,
        conditionConfirmed: true,
      },
    );
    assert.equal(expiredReturn.status, 409);

    const returnCodeResponse = await request(
      "POST",
      `/desk-codes/loans/${loanId}/return`,
      borrowerToken,
    );
    assert.equal(returnCodeResponse.status, 201);
    const returnCode = returnCodeResponse.data.code as string;
    const returned = await request("PATCH", `/loans/${loanId}/return`, adminToken, {
      code: returnCode,
      outcome: "DAMAGED",
      note: "Workflow test inspection",
      identityConfirmed: true,
      conditionConfirmed: true,
    });
    assert.equal(returned.status, 200);
    assert.equal(returned.data.status, "RETURNED");
    const consumedReturnCode = await prisma.deskCode.findFirstOrThrow({
      where: { loanId, action: "RETURN", usedAt: { not: null } },
    });
    assert.ok(consumedReturnCode.identityVerifiedAt);
    assert.ok(consumedReturnCode.conditionVerifiedAt);
    assert.equal(consumedReturnCode.processedById, admin.id);

    const reservationCodeResponse = await request(
      "POST",
      `/desk-codes/reservations/${reservationId}/checkout`,
      borrowerToken,
    );
    assert.equal(reservationCodeResponse.status, 201);
    const reservationPickup = await request(
      "PATCH",
      `/reservations/${reservationId}/pickup`,
      adminToken,
      {
        code: reservationCodeResponse.data.code,
        identityConfirmed: true,
      },
    );
    assert.equal(reservationPickup.status, 200);
    const pickedReservation = reservationPickup.data.reservation as Record<string, unknown>;
    const pickedLoan = reservationPickup.data.loan as Record<string, unknown>;
    assert.equal(pickedReservation.status, "COMPLETED");
    assert.equal(pickedLoan.status, "BORROWED");
    loanIds.push(pickedLoan.id as number);

    const offer = await prisma.waitlistEntry.create({
      data: {
        userId: userId!,
        itemId: item.id,
        quantity: 1,
        wantedDate: new Date(`${day(10)}T00:00:00`),
        pickupTime: "10:00",
        wantedReturn: new Date(`${day(11)}T23:59:59`),
        purpose: "Workflow waitlist claim",
        status: "OFFERED",
        offeredAt: new Date(),
        offerExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    waitlistId = offer.id;
    const claim = await request(
      "POST",
      `/waitlist/${offer.id}/claim`,
      borrowerToken,
    );
    assert.equal(claim.status, 201);
    assert.equal(claim.data.status, "APPROVED");
    reservationIds.push(claim.data.id as number);
  },
);

after(async () => {
  if (server.listening) {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
  if (userId !== null) {
    await prisma.deskCode.deleteMany({ where: { userId } });
    await prisma.notification.deleteMany({ where: { userId } });
    await prisma.waitlistEntry.deleteMany({ where: { userId } });
  }
  if (waitlistId !== null) {
    await prisma.waitlistEntry.deleteMany({ where: { id: waitlistId } });
  }
  if (reservationIds.length) {
    await prisma.deskCode.deleteMany({
      where: { reservationId: { in: reservationIds } },
    });
    await prisma.reservation.deleteMany({
      where: { id: { in: reservationIds } },
    });
  }
  if (loanIds.length) {
    await prisma.deskCode.deleteMany({ where: { loanId: { in: loanIds } } });
    await prisma.loan.deleteMany({ where: { id: { in: loanIds } } });
  }
  if (itemId !== null) {
    await prisma.waitlistEntry.deleteMany({ where: { itemId } });
    await prisma.reservation.deleteMany({ where: { itemId } });
    await prisma.loan.deleteMany({ where: { itemId } });
    await prisma.item.delete({ where: { id: itemId } });
  }
  if (categoryId !== null) {
    await prisma.category.delete({ where: { id: categoryId } });
  }
  if (userId !== null) {
    await prisma.user.delete({ where: { id: userId } });
  }
  if (adminId !== null) {
    await prisma.user.delete({ where: { id: adminId } });
  }
  await prisma.$disconnect();
});
