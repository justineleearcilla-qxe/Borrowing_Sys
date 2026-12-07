import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createServer } from "node:http";
import { after, test } from "node:test";
import bcrypt from "bcryptjs";
import { env } from "../src/config/env";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { hashToken } from "../src/lib/session";
import {
  expireApprovedLoanIfMissedPickup,
  markBorrowedLoanOverdueIfDue,
  schoolDateCutoff,
} from "../src/services/cron";
import { issueLoanDeskCode } from "../src/services/deskCode";
import {
  findOrCreateGoogleUser,
  normalizeGoogleIdentity,
} from "../src/services/googleAuth";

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
let traditionalUserId: number | null = null;
let itemId: number | null = null;
let categoryId: number | null = null;
let waitlistId: number | null = null;
const googleUserIds: number[] = [];
const loanIds: number[] = [];
const reservationIds: number[] = [];
const supportConcernIds: number[] = [];
const verificationEmails: string[] = [];
interface TestClient {
  cookies: Map<string, string>;
  csrfToken: string | null;
}
const clients = new Map<string, TestClient>();

function getClient(clientId: string): TestClient {
  let client = clients.get(clientId);
  if (!client) {
    client = { cookies: new Map(), csrfToken: null };
    clients.set(clientId, client);
  }
  return client;
}

function saveCookies(client: TestClient, response: Response): void {
  const setCookie = response.headers.get("set-cookie");
  if (!setCookie) return;

  for (const entry of setCookie.split(/,\s*(?=[^;,]+=)/)) {
    const cookie = entry.split(";", 1)[0];
    const separator = cookie.indexOf("=");
    if (separator <= 0) continue;
    const name = cookie.slice(0, separator);
    const value = cookie.slice(separator + 1);
    if (value) client.cookies.set(name, value);
    else client.cookies.delete(name);
  }
}

function cookieHeader(client: TestClient): string {
  return Array.from(client.cookies, ([name, value]) => `${name}=${value}`).join("; ");
}

function day(offset: number): string {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

async function request(
  method: string,
  path: string,
  clientId: string,
  body?: unknown,
  includeCsrf = true,
  origin?: string,
): Promise<{ status: number; data: Record<string, unknown> }> {
  const client = getClient(clientId);
  const stateChanging = ["POST", "PUT", "PATCH", "DELETE"].includes(method.toUpperCase());
  if (stateChanging && includeCsrf && !client.csrfToken) {
    const csrfResponse = await fetch(`${baseUrl}/auth/csrf`, {
      headers: client.cookies.size ? { Cookie: cookieHeader(client) } : undefined,
    });
    saveCookies(client, csrfResponse);
    const csrfData: unknown = await csrfResponse.json();
    assert.ok(csrfData && typeof csrfData === "object");
    const value = (csrfData as { csrfToken?: unknown }).csrfToken;
    if (typeof value !== "string") {
      throw new Error("CSRF bootstrap did not return a token");
    }
    client.csrfToken = value;
  }

  const headers: Record<string, string> = {};
  if (client.cookies.size) headers.Cookie = cookieHeader(client);
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (stateChanging && includeCsrf && client.csrfToken) {
    headers["X-CSRF-Token"] = client.csrfToken;
  }
  if (origin) headers.Origin = origin;

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  saveCookies(client, response);
  const data: unknown = await response.json();
  assert.ok(data && typeof data === "object" && !Array.isArray(data));
  return { status: response.status, data: data as Record<string, unknown> };
}

async function requestList(
  path: string,
  clientId: string,
): Promise<{ status: number; data: Array<Record<string, unknown>> }> {
  const client = getClient(clientId);
  const response = await fetch(`${baseUrl}${path}`, {
    headers: client.cookies.size ? { Cookie: cookieHeader(client) } : undefined,
  });
  const data: unknown = await response.json();
  assert.ok(Array.isArray(data));
  return {
    status: response.status,
    data: data as Array<Record<string, unknown>>,
  };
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

    assert.equal(
      schoolDateCutoff(new Date("2026-12-05T15:59:59.999Z")).toISOString(),
      "2026-12-05T00:00:00.000Z",
    );
    assert.equal(
      schoolDateCutoff(new Date("2026-12-05T16:00:00.000Z")).toISOString(),
      "2026-12-06T00:00:00.000Z",
    );

    const unauthenticated = await request("GET", "/auth/me", "unauthenticated");
    assert.equal(unauthenticated.status, 401);

    const stamp = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
    if (!env.GOOGLE_CLIENT_ID) {
      const unavailableGoogleSignIn = await request(
        "POST",
        "/auth/google",
        "google-sign-in-unconfigured",
        { credential: "unused-test-credential" },
      );
      assert.equal(unavailableGoogleSignIn.status, 503);
    }

    const email = `workflow-${stamp}${env.SCHOOL_EMAIL_DOMAIN}`;
    verificationEmails.push(email);
    const password = "WorkflowTest123!";
    const borrowerToken = "borrower";
    const failedLoginEmail = `workflow-rate-limit-${stamp}${env.SCHOOL_EMAIL_DOMAIN}`;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const failedLogin = await request(
        "POST",
        "/auth/login",
        `failed-login-${attempt}`,
        { email: failedLoginEmail, password: "WrongPassword123!" },
      );
      assert.equal(failedLogin.status, 401);
    }

    const previousEmailLinkRegistrationSetting =
      env.EMAIL_LINK_REGISTRATION_ENABLED;
    env.EMAIL_LINK_REGISTRATION_ENABLED = false;
    const hiddenEmailLinkRequest = await request(
      "POST",
      "/auth/register",
      "hidden-email-link",
      {
        name: "Hidden Email Link Account",
        email: `workflow-hidden-link-${stamp}${env.SCHOOL_EMAIL_DOMAIN}`,
      },
    );
    assert.equal(hiddenEmailLinkRequest.status, 404);
    const hiddenEmailLinkVerification = await request(
      "POST",
      "/auth/register/verify",
      "hidden-email-link",
      { token: "a".repeat(64), password },
    );
    assert.equal(hiddenEmailLinkVerification.status, 404);
    env.EMAIL_LINK_REGISTRATION_ENABLED = true;

    const mailOutput: string[] = [];
    const originalConsoleInfo = console.info;
    console.info = (...data: unknown[]) => {
      mailOutput.push(data.map(String).join(" "));
    };
    let registration: { status: number; data: Record<string, unknown> };
    try {
      registration = await request(
        "POST",
        "/auth/register",
        borrowerToken,
        {
          name: "Workflow Test Borrower",
          email,
          department: "College of Computer Studies (CCS)",
        },
        true,
        env.CLIENT_ORIGIN.split(",")[0].trim(),
      );
    } finally {
      console.info = originalConsoleInfo;
    }
    assert.equal(registration.status, 202);
    assert.equal("user" in registration.data, false);
    assert.equal(
      await prisma.user.findUnique({ where: { email } }),
      null,
    );

    const verificationToken = mailOutput.join("\n").match(/#([a-f0-9]{64})/)?.[1];
    assert.ok(verificationToken, "registration should send or log a verification link");
    const weakPassword = await request(
      "POST",
      "/auth/register/verify",
      borrowerToken,
      { token: verificationToken, password: "password" },
    );
    assert.equal(weakPassword.status, 400);

    const completedRegistration = await request(
      "POST",
      "/auth/register/verify",
      borrowerToken,
      { token: verificationToken, password },
    );
    assert.equal(completedRegistration.status, 201);
    const registeredUser = completedRegistration.data.user as Record<string, unknown>;
    assert.equal(registeredUser.status, "ACTIVE");
    assert.equal(registeredUser.role, "STUDENT");
    assert.equal("token" in completedRegistration.data, false);
    assert.equal(
      registeredUser.department,
      "College of Computer Studies (CCS)",
    );
    userId = registeredUser.id as number;

    const linkedGoogleIdentity = normalizeGoogleIdentity({
      sub: `workflow-google-${stamp}`,
      email,
      email_verified: true,
      hd: env.GOOGLE_HOSTED_DOMAIN,
      name: "Workflow Google Borrower",
    });
    const registeredBeforeGoogleLink = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
    const linkedGoogleUser = await findOrCreateGoogleUser(linkedGoogleIdentity);
    assert.equal(linkedGoogleUser.id, userId);
    assert.equal(linkedGoogleUser.googleSubject, linkedGoogleIdentity.subject);
    assert.equal(linkedGoogleUser.passwordHash, registeredBeforeGoogleLink.passwordHash);

    const googleOnlyIdentity = normalizeGoogleIdentity({
      sub: `workflow-google-only-${stamp}`,
      email: `workflow-google-only-${stamp}${env.SCHOOL_EMAIL_DOMAIN}`,
      email_verified: true,
      hd: env.GOOGLE_HOSTED_DOMAIN,
      name: "Workflow Google-Only Borrower",
    });
    const googleOnlyUser = await findOrCreateGoogleUser(googleOnlyIdentity);
    googleUserIds.push(googleOnlyUser.id);
    assert.equal(googleOnlyUser.passwordHash, null);
    assert.equal(googleOnlyUser.role, "STUDENT");
    assert.equal(googleOnlyUser.status, "ACTIVE");
    assert.equal(
      (await findOrCreateGoogleUser(googleOnlyIdentity)).id,
      googleOnlyUser.id,
    );
    const passwordLoginForGoogleOnlyUser = await request(
      "POST",
      "/auth/login",
      "google-only-password-login",
      {
        email: googleOnlyIdentity.email,
        password: "UnusedPassword123!",
      },
    );
    assert.equal(passwordLoginForGoogleOnlyUser.status, 401);

    assert.throws(
      () =>
        normalizeGoogleIdentity({
          sub: `unverified-${stamp}`,
          email: `unverified-${stamp}${env.SCHOOL_EMAIL_DOMAIN}`,
          email_verified: false,
          hd: env.GOOGLE_HOSTED_DOMAIN,
        }),
      /verified Google Workspace account/,
    );
    assert.throws(
      () =>
        normalizeGoogleIdentity({
          sub: `wrong-domain-${stamp}`,
          email: `wrong-domain-${stamp}${env.SCHOOL_EMAIL_DOMAIN}`,
          email_verified: true,
          hd: "not-cspc.edu",
        }),
      /verified Google Workspace account/,
    );

    const tokenRecord = await prisma.emailVerificationToken.findFirst({
      where: { email },
    });
    assert.ok(tokenRecord);
    assert.equal(tokenRecord.usedAt instanceof Date, true);
    assert.notEqual(tokenRecord.tokenHash, verificationToken);

    const reusedVerification = await request(
      "POST",
      "/auth/register/verify",
      borrowerToken,
      { token: verificationToken, password },
    );
    assert.equal(reusedVerification.status, 401);

    const expiredToken = crypto.randomBytes(32).toString("hex");
    const expiredEmail = `workflow-expired-${stamp}${env.SCHOOL_EMAIL_DOMAIN}`;
    verificationEmails.push(expiredEmail);
    await prisma.emailVerificationToken.create({
      data: {
        email: expiredEmail,
        name: "Expired Workflow Account",
        tokenHash: hashToken(expiredToken),
        expiresAt: new Date(Date.now() - 1000),
      },
    });
    const expiredVerification = await request(
      "POST",
      "/auth/register/verify",
      borrowerToken,
      { token: expiredToken, password },
    );
    assert.equal(expiredVerification.status, 401);
    assert.equal(
      await prisma.user.findUnique({ where: { email: expiredEmail } }),
      null,
    );

    const login = await request("POST", "/auth/login", borrowerToken, { email, password });
    assert.equal(login.status, 200);
    assert.equal("token" in login.data, false);

    const missingCsrf = await request(
      "POST",
      "/loans",
      borrowerToken,
      {},
      false,
    );
    assert.equal(missingCsrf.status, 403);
    const untrustedOrigin = await request(
      "POST",
      "/auth/logout",
      borrowerToken,
      undefined,
      true,
      "https://attacker.example",
    );
    assert.equal(untrustedOrigin.status, 403);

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
    const adminToken = "admin";
    const adminLogin = await request("POST", "/auth/login", adminToken, {
      email: adminEmail,
      password,
    });
    assert.equal(adminLogin.status, 200);
    assert.equal("token" in adminLogin.data, false);

    const traditionalEmail = `workflow-traditional-${stamp}${env.SCHOOL_EMAIL_DOMAIN}`;
    const traditionalRegistration = await request(
      "POST",
      "/auth/register/traditional",
      "traditional-registration",
      {
        name: "Traditional Workflow Borrower",
        email: traditionalEmail,
        password,
        department: "College of Computer Studies (CCS)",
      },
    );
    assert.equal(traditionalRegistration.status, 202);
    assert.equal("user" in traditionalRegistration.data, false);
    const traditionalUser = await prisma.user.findUniqueOrThrow({
      where: { email: traditionalEmail },
    });
    traditionalUserId = traditionalUser.id;
    assert.equal(traditionalUser.status, "PENDING");
    assert.equal(traditionalUser.role, "STUDENT");
    assert.notEqual(traditionalUser.passwordHash, password);
    assert.equal(
      await prisma.emailVerificationToken.findFirst({
        where: { email: traditionalEmail },
      }),
      null,
    );

    const pendingTraditionalLogin = await request(
      "POST",
      "/auth/login",
      "traditional-pending-login",
      { email: traditionalEmail, password },
    );
    assert.equal(pendingTraditionalLogin.status, 403);

    const approvedTraditionalUser = await request(
      "PATCH",
      `/users/${traditionalUser.id}/approve`,
      adminToken,
    );
    assert.equal(approvedTraditionalUser.status, 200);
    assert.equal(approvedTraditionalUser.data.status, "ACTIVE");
    const approvedTraditionalLogin = await request(
      "POST",
      "/auth/login",
      "traditional-approved-login",
      { email: traditionalEmail, password },
    );
    assert.equal(approvedTraditionalLogin.status, 200);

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

    const sameDayLoan = await prisma.loan.create({
      data: {
        userId: userId!,
        itemId: item.id,
        quantity: 1,
        purpose: "Same-day pickup expiry boundary",
        dateNeeded: schoolDateCutoff(new Date()),
        returnDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
        status: "APPROVED",
      },
    });
    loanIds.push(sameDayLoan.id);
    assert.equal(
      await expireApprovedLoanIfMissedPickup(sameDayLoan.id),
      false,
    );

    const noShowLoan = await prisma.loan.create({
      data: {
        userId: userId!,
        itemId: item.id,
        quantity: 1,
        purpose: "Missed pickup expiry workflow",
        dateNeeded: new Date("2000-01-01T00:00:00.000Z"),
        returnDate: new Date("2000-01-02T00:00:00.000Z"),
        status: "APPROVED",
      },
    });
    loanIds.push(noShowLoan.id);
    const noShowCode = await issueLoanDeskCode(
      userId!,
      noShowLoan.id,
      "CHECKOUT",
    );
    assert.match(noShowCode.code, /^\d{6}$/);

    assert.equal(
      await expireApprovedLoanIfMissedPickup(noShowLoan.id),
      true,
    );
    assert.equal(
      await expireApprovedLoanIfMissedPickup(noShowLoan.id),
      false,
    );
    const expiredNoShowLoan = await prisma.loan.findUniqueOrThrow({
      where: { id: noShowLoan.id },
    });
    assert.equal(expiredNoShowLoan.status, "EXPIRED");
    assert.match(expiredNoShowLoan.remarks ?? "", /pickup date passed/i);
    const revokedNoShowCode = await prisma.deskCode.findFirstOrThrow({
      where: { loanId: noShowLoan.id, action: "CHECKOUT" },
    });
    assert.ok(revokedNoShowCode.revokedAt);
    const noShowPenalty = await prisma.creditPenalty.findMany({
      where: { loanId: noShowLoan.id, reason: "MISSED_PICKUP" },
    });
    assert.equal(noShowPenalty.length, 1);
    assert.equal(noShowPenalty[0].points, 1);
    const borrowerAfterNoShow = await prisma.user.findUniqueOrThrow({
      where: { id: userId! },
    });
    assert.equal(borrowerAfterNoShow.penaltyPoints, 1);

    await prisma.item.update({
      where: { id: item.id },
      data: { totalQuantity: 2 },
    });
    const lateReturnLoan = await prisma.loan.create({
      data: {
        userId: userId!,
        itemId: item.id,
        quantity: 1,
        purpose: "Late return penalty workflow",
        dateNeeded: new Date("2000-01-01T00:00:00.000Z"),
        returnDate: new Date("2000-01-02T00:00:00.000Z"),
        status: "BORROWED",
      },
    });
    loanIds.push(lateReturnLoan.id);
    const lateReturnCode = await issueLoanDeskCode(
      userId!,
      lateReturnLoan.id,
      "RETURN",
    );
    const lateReturn = await request(
      "PATCH",
      `/loans/${lateReturnLoan.id}/return`,
      adminToken,
      {
        code: lateReturnCode.code,
        outcome: "OK",
        identityConfirmed: true,
        conditionConfirmed: true,
      },
    );
    assert.equal(lateReturn.status, 200);
    assert.equal(lateReturn.data.status, "RETURNED");
    const overduePenalty = await prisma.creditPenalty.findFirstOrThrow({
      where: { loanId: lateReturnLoan.id, reason: "OVERDUE_RETURN" },
    });
    assert.equal(overduePenalty.points, 2);
    const borrowerAfterLateReturn = await prisma.user.findUniqueOrThrow({
      where: { id: userId! },
    });
    assert.equal(borrowerAfterLateReturn.penaltyPoints, 3);

    const overdueLoan = await prisma.loan.create({
      data: {
        userId: userId!,
        itemId: item.id,
        quantity: 1,
        purpose: "Overdue transition workflow",
        dateNeeded: new Date("2000-01-01T00:00:00.000Z"),
        returnDate: new Date("2000-01-02T00:00:00.000Z"),
        status: "BORROWED",
      },
    });
    loanIds.push(overdueLoan.id);
    assert.equal(await markBorrowedLoanOverdueIfDue(overdueLoan.id), true);
    assert.equal(await markBorrowedLoanOverdueIfDue(overdueLoan.id), false);
    const overdueLoanStatus = await prisma.loan.findUniqueOrThrow({
      where: { id: overdueLoan.id },
    });
    assert.equal(overdueLoanStatus.status, "OVERDUE");
    const overdueCronPenalty = await prisma.creditPenalty.findFirstOrThrow({
      where: { loanId: overdueLoan.id, reason: "OVERDUE_RETURN" },
    });
    assert.equal(overdueCronPenalty.points, 2);
    const borrowerAfterOverdueSweep = await prisma.user.findUniqueOrThrow({
      where: { id: userId! },
    });
    assert.equal(borrowerAfterOverdueSweep.penaltyPoints, 5);

    const blacklistThresholdLoan = await prisma.loan.create({
      data: {
        userId: userId!,
        itemId: item.id,
        quantity: 1,
        purpose: "Blacklist threshold workflow",
        dateNeeded: new Date("2000-01-01T00:00:00.000Z"),
        returnDate: new Date("2000-01-02T00:00:00.000Z"),
        status: "APPROVED",
      },
    });
    loanIds.push(blacklistThresholdLoan.id);
    assert.equal(
      await expireApprovedLoanIfMissedPickup(blacklistThresholdLoan.id),
      true,
    );
    const borrowerAtBlacklistThreshold = await prisma.user.findUniqueOrThrow({
      where: { id: userId! },
    });
    assert.equal(borrowerAtBlacklistThreshold.penaltyPoints, 6);
    assert.equal(borrowerAtBlacklistThreshold.isBlacklisted, true);

    const mineAfterNoShow = await requestList("/loans/mine", borrowerToken);
    assert.equal(
      mineAfterNoShow.data.find((loan) => loan.id === noShowLoan.id)?.status,
      "EXPIRED",
    );
    const activeAdminLoans = await requestList(
      "/loans?status=APPROVED",
      adminToken,
    );
    assert.equal(
      activeAdminLoans.data.some((loan) => loan.id === noShowLoan.id),
      false,
    );
    const creditsAfterPenalties = await request(
      "GET",
      "/credits/mine",
      borrowerToken,
    );
    assert.equal(creditsAfterPenalties.data.credits, 0);
    assert.equal(creditsAfterPenalties.data.unattributedPenaltyPoints, 0);
    assert.equal(
      (creditsAfterPenalties.data.penaltyEvents as Array<Record<string, unknown>>)
        .length,
      4,
    );
    assert.equal(creditsAfterPenalties.data.isBlacklisted, true);
    assert.ok(
      (creditsAfterPenalties.data.penaltyEvents as Array<Record<string, unknown>>)
        .some((event) => event.reason === "MISSED_PICKUP"),
    );
    assert.ok(
      (creditsAfterPenalties.data.penaltyEvents as Array<Record<string, unknown>>)
        .some((event) => event.reason === "OVERDUE_RETURN"),
    );

    const invalidConcern = await request("POST", "/concerns", borrowerToken, {
      category: "UNSUPPORTED",
      subject: "Testing concern validation",
      message: "This category is not supported.",
    });
    assert.equal(invalidConcern.status, 400);

    const submittedConcern = await request("POST", "/concerns", borrowerToken, {
      category: "EQUIPMENT",
      subject: `Workflow concern ${stamp}`,
      message: "The projector display is flickering during class.",
    });
    assert.equal(submittedConcern.status, 201);
    const concernId = submittedConcern.data.id as number;
    supportConcernIds.push(concernId);
    assert.equal(submittedConcern.data.status, "NEW");
    assert.equal(
      (submittedConcern.data.messages as Array<Record<string, unknown>>).length,
      1,
    );

    const ownConcern = await request(
      "GET",
      `/concerns/${concernId}`,
      borrowerToken,
    );
    assert.equal(ownConcern.status, 200);
    const foreignConcern = await request(
      "GET",
      `/concerns/${concernId}`,
      "traditional-approved-login",
    );
    assert.equal(foreignConcern.status, 404);

    const ownerConcerns = await requestList("/concerns/mine", borrowerToken);
    assert.ok(ownerConcerns.data.some((concern) => concern.id === concernId));
    const adminConcerns = await requestList(
      "/concerns/admin?status=NEW",
      adminToken,
    );
    assert.ok(adminConcerns.data.some((concern) => concern.id === concernId));
    const forbiddenAdminQueue = await request(
      "GET",
      "/concerns/admin",
      borrowerToken,
    );
    assert.equal(forbiddenAdminQueue.status, 403);

    const forbiddenStatusChange = await request(
      "PATCH",
      `/concerns/${concernId}/status`,
      borrowerToken,
      { status: "RESOLVED" },
    );
    assert.equal(forbiddenStatusChange.status, 403);

    const adminReply = await request(
      "POST",
      `/concerns/${concernId}/messages`,
      adminToken,
      { body: "Please bring the projector to the equipment desk for inspection." },
    );
    assert.equal(adminReply.status, 201);
    const replyNotifications = await requestList(
      "/notifications",
      borrowerToken,
    );
    assert.ok(
      replyNotifications.data.some(
        (notification) =>
          notification.type === "CONCERN_REPLY" &&
          notification.link === `/my-concerns/${concernId}`,
      ),
    );

    const waitingOnUser = await request(
      "PATCH",
      `/concerns/${concernId}/status`,
      adminToken,
      { status: "WAITING_ON_USER" },
    );
    assert.equal(waitingOnUser.status, 200);
    assert.equal(waitingOnUser.data.status, "WAITING_ON_USER");
    const statusNotifications = await requestList(
      "/notifications",
      borrowerToken,
    );
    assert.ok(
      statusNotifications.data.some(
        (notification) =>
          notification.type === "CONCERN_STATUS" &&
          notification.link === `/my-concerns/${concernId}`,
      ),
    );

    const userReply = await request(
      "POST",
      `/concerns/${concernId}/messages`,
      borrowerToken,
      { body: "I can bring it to the desk after class." },
    );
    assert.equal(userReply.status, 201);
    const reopenedConcern = await request(
      "GET",
      `/concerns/${concernId}`,
      adminToken,
    );
    assert.equal(reopenedConcern.data.status, "IN_REVIEW");

    const resolvedConcern = await request(
      "PATCH",
      `/concerns/${concernId}/status`,
      adminToken,
      { status: "RESOLVED" },
    );
    assert.equal(resolvedConcern.data.status, "RESOLVED");
    const followUp = await request(
      "POST",
      `/concerns/${concernId}/messages`,
      borrowerToken,
      { body: "The display still flickers after the inspection." },
    );
    assert.equal(followUp.status, 201);
    const reopenedAfterResolution = await request(
      "GET",
      `/concerns/${concernId}`,
      borrowerToken,
    );
    assert.equal(reopenedAfterResolution.data.status, "IN_REVIEW");
  },
);

after(async () => {
  if (server.listening) {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
  if (supportConcernIds.length) {
    await prisma.supportConcern.deleteMany({
      where: { id: { in: supportConcernIds } },
    });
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
    await prisma.creditPenalty.deleteMany({
      where: { loanId: { in: loanIds } },
    });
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
  if (traditionalUserId !== null) {
    await prisma.session.deleteMany({
      where: { userId: traditionalUserId },
    });
    await prisma.user.delete({ where: { id: traditionalUserId } });
  }
  if (googleUserIds.length) {
    await prisma.user.deleteMany({ where: { id: { in: googleUserIds } } });
  }
  if (verificationEmails.length) {
    await prisma.emailVerificationToken.deleteMany({
      where: { email: { in: verificationEmails } },
    });
  }
  await prisma.$disconnect();
  env.EMAIL_LINK_REGISTRATION_ENABLED = false;
});
