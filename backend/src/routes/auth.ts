import { Router, type NextFunction, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import zxcvbn from "zxcvbn";
import crypto from "crypto";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { requireAuth } from "../middleware/auth";
import { rateLimit } from "../middleware/rateLimit";
import {
  clearCsrfCookie,
  readCsrfToken,
  setCsrfCookie,
} from "../middleware/csrf";
import { createSession, revokeSession, rotateSession, clearAuthCookies, hashToken } from "../lib/session";
import { logAuthFailure } from "../lib/securityLog";
import { ApiError, asyncHandler } from "../utils/http";
import { sanitizeUser } from "../utils/serialize";
import { getVerificationMailMode, sendVerificationMail } from "../services/mailer";
import {
  CompleteRegistrationSchema,
  GoogleLoginSchema,
  RegisterSchema,
  TraditionalRegisterSchema,
  LoginSchema,
} from "../lib/validation";
import { validateBody } from "../lib/validation";
import { findOrCreateGoogleUser, verifyGoogleCredential } from "../services/googleAuth";

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: "Too many sign-in attempts. Please wait a few minutes and try again.",
});

const googleAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: "Too many Google sign-in attempts. Please wait and try again.",
});

const accountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyFn: (req) => {
    const body = req.body as { email?: string } | undefined;
    return body?.email ? `acct:${String(body.email).toLowerCase()}` : `acct:unknown`;
  },
  message: "Too many attempts for this account. Please wait and try again.",
});

const traditionalRegistrationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: "Too many registration attempts. Please wait and try again.",
});

const verificationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 3,
  keyFn: (req) => {
    const body = req.body as { email?: string } | undefined;
    return body?.email
      ? `verification:${String(body.email).toLowerCase()}`
      : "verification:unknown";
  },
  message: "Too many verification requests. Please wait and try again.",
});

const verificationIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: "Too many verification attempts. Please wait and try again.",
});

function requireEmailLinkRegistration(
  _req: Request,
  _res: Response,
  next: NextFunction,
): void {
  if (!env.EMAIL_LINK_REGISTRATION_ENABLED) {
    next(new ApiError(404, "Email-link registration is currently unavailable."));
    return;
  }
  next();
}

interface AccountFailures {
  count: number;
  lockedUntil: number;
}

const accountFailures = new Map<string, AccountFailures>();
const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

function recordFailure(email: string): void {
  const key = email.toLowerCase();
  const entry = accountFailures.get(key) || { count: 0, lockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= LOCKOUT_THRESHOLD) {
    entry.lockedUntil = Date.now() + LOCKOUT_MS;
  }
  accountFailures.set(key, entry);
}

function resetFailures(email: string): void {
  accountFailures.delete(email.toLowerCase());
}

function isLocked(email: string): { locked: boolean; lockedUntil?: number } {
  const entry = accountFailures.get(email.toLowerCase());
  if (!entry) return { locked: false };
  if (entry.lockedUntil > 0 && Date.now() < entry.lockedUntil) {
    return { locked: true, lockedUntil: entry.lockedUntil };
  }
  accountFailures.delete(email.toLowerCase());
  return { locked: false };
}

router.get(
  "/csrf",
  asyncHandler(async (req, res) => {
    const csrfToken =
      readCsrfToken(req.cookies?.csrf_token) ?? setCsrfCookie(res);
    res.setHeader("Cache-Control", "no-store, private");
    res.json({ csrfToken });
  }),
);

router.post(
  "/register/traditional",
  traditionalRegistrationLimiter,
  accountLimiter,
  validateBody(TraditionalRegisterSchema),
  asyncHandler(async (req, res) => {
    const { name, email, password, department } = req.body;

    if (!email.endsWith(env.SCHOOL_EMAIL_DOMAIN)) {
      throw new ApiError(
        400,
        `Registration is limited to ${env.SCHOOL_EMAIL_DOMAIN} email addresses`,
      );
    }

    const strength = zxcvbn(password);
    if (strength.score < 3) {
      throw new ApiError(
        400,
        "Password is too weak. Please use a longer or more complex password.",
      );
    }

    const responseMessage =
      "If eligible, your account is awaiting administrator approval.";
    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existing) {
      return res.status(202).json({ message: responseMessage });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    try {
      await prisma.user.create({
        data: {
          name,
          email,
          passwordHash,
          role: "STUDENT",
          status: "PENDING",
          department: department ?? null,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return res.status(202).json({ message: responseMessage });
      }
      throw error;
    }

    res.status(202).json({ message: responseMessage });
  }),
);

router.post(
  "/register",
  requireEmailLinkRegistration,
  verificationIpLimiter,
  verificationLimiter,
  validateBody(RegisterSchema),
  asyncHandler(async (req, res) => {
    const { name, email, department } = req.body;

    if (!email.endsWith(env.SCHOOL_EMAIL_DOMAIN)) {
      throw new ApiError(400, `Registration is limited to ${env.SCHOOL_EMAIL_DOMAIN} email addresses`);
    }

    const mailMode = getVerificationMailMode();
    if (mailMode === "unavailable") {
      throw new ApiError(
        503,
        "Email verification is unavailable. Please contact the administrator.",
      );
    }
    const responseMessage =
      mailMode === "console"
        ? "If this email is eligible, check the backend console for a local verification link."
        : "If this email is eligible for registration, verification instructions will be sent.";

    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existing) {
      return res.status(202).json({ message: responseMessage });
    }

    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    await prisma.emailVerificationToken.updateMany({
      where: { email, usedAt: null },
      data: { usedAt: new Date() },
    });

    const verification = await prisma.emailVerificationToken.create({
      data: {
<<<<<<< HEAD
        name: displayName,
        email: normalizedEmail,
        passwordHash,
        role: "STUDENT",
        status: "PENDING",
        department: departmentName,
      },
    });

    res.status(201).json({
      message: "Registration submitted. An administrator must approve your account before you can sign in.",
      user: sanitizeUser(user),
=======
        email,
        name,
        department: department ?? null,
        tokenHash,
        expiresAt,
      },
    });

    const verificationUrl = new URL(
      "/auth/cspc-verify",
      env.CLIENT_ORIGIN.split(",")[0].trim(),
    );
    verificationUrl.hash = token;

    try {
      await sendVerificationMail(
        email,
        "Verify your EquipHub email",
        `Complete your EquipHub registration and set your password using this link:\n${verificationUrl.toString()}\n\nThis link expires in 15 minutes and can only be used once. If you did not request it, you can ignore this email.`,
      );
    } catch {
      await prisma.emailVerificationToken.update({
        where: { id: verification.id },
        data: { usedAt: new Date() },
      });
      console.error("[mail:error] verification email delivery failed");
      throw new ApiError(
        503,
        "We could not send the verification email. Please try again later.",
      );
    }

    res.status(202).json({
      message: responseMessage,
>>>>>>> 7e3a106 (Prepare EquipHub auth and concern workflows)
    });
  }),
);

router.post(
  "/register/verify",
  requireEmailLinkRegistration,
  verificationIpLimiter,
  validateBody(CompleteRegistrationSchema),
  asyncHandler(async (req, res) => {
    const { token, password } = req.body;
    const now = new Date();
    const verification = await prisma.emailVerificationToken.findFirst({
      where: {
        tokenHash: hashToken(token),
        usedAt: null,
        expiresAt: { gt: now },
        name: { not: null },
      },
    });

    if (!verification || !verification.name) {
      throw new ApiError(401, "Invalid or expired verification link");
    }
    const name = verification.name;
    if (!verification.email.endsWith(env.SCHOOL_EMAIL_DOMAIN)) {
      throw new ApiError(401, "Invalid or expired verification link");
    }

    const strength = zxcvbn(password);
    if (strength.score < 3) {
      throw new ApiError(
        400,
        "Password is too weak. Please use a longer or more complex password.",
      );
    }

    const passwordHash = await bcrypt.hash(password, 12);
    let user;
    try {
      user = await prisma.$transaction(async (transaction) => {
        const consumed = await transaction.emailVerificationToken.updateMany({
          where: {
            id: verification.id,
            usedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { usedAt: new Date() },
        });
        if (consumed.count !== 1) {
          throw new ApiError(401, "Invalid or expired verification link");
        }

        return transaction.user.create({
          data: {
            name,
            email: verification.email,
            passwordHash,
            role: "STUDENT",
            status: "ACTIVE",
            department: verification.department,
          },
        });
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        await prisma.emailVerificationToken.updateMany({
          where: { id: verification.id, usedAt: null },
          data: { usedAt: new Date() },
        });
        throw new ApiError(
          409,
          "An account with this email already exists. Please sign in.",
        );
      }
      throw error;
    }

    await createSession(user.id, res);
    res.status(201).json({ user: sanitizeUser(user) });
  }),
);

router.post(
  "/login",
  authLimiter,
  accountLimiter,
  validateBody(LoginSchema),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body;

    const lock = isLocked(email);
    if (lock.locked) {
      const retryAfter = Math.ceil((lock.lockedUntil! - Date.now()) / 1000);
      res.setHeader("Retry-After", String(retryAfter));
      throw new ApiError(429, "Too many failed attempts. Please try again later.");
    }

    const usesCurrentDomain = email.endsWith(env.SCHOOL_EMAIL_DOMAIN);
    const legacyLoginAllowed =
      env.LEGACY_SCHOOL_EMAIL_DOMAIN !== "" &&
      env.LEGACY_SCHOOL_EMAIL_LOGIN_UNTIL !== null &&
      Date.now() < env.LEGACY_SCHOOL_EMAIL_LOGIN_UNTIL.getTime() &&
      email.endsWith(env.LEGACY_SCHOOL_EMAIL_DOMAIN);
    if (!usesCurrentDomain && !legacyLoginAllowed) {
      recordFailure(email);
      logAuthFailure("login_failure", req, email, "invalid_domain");
      throw new ApiError(401, "Invalid email or password");
    }
    const user = await prisma.user.findUnique({
      where: { email },
    });
    if (!user) {
      recordFailure(email);
      logAuthFailure("login_failure", req, email, "user_not_found");
      throw new ApiError(401, "Invalid email or password");
    }
    const ok =
      user.passwordHash !== null &&
      (await bcrypt.compare(password, user.passwordHash));
    if (!ok) {
      recordFailure(email);
      logAuthFailure("login_failure", req, email, "wrong_password");
      throw new ApiError(401, "Invalid email or password");
    }
    if (user.status === "PENDING") {
      throw new ApiError(403, "Your account is pending administrator approval.");
    }
    if (user.status === "INACTIVE") {
      throw new ApiError(403, "Your account is inactive. Contact an administrator for help.");
    }
    resetFailures(email);
    await createSession(user.id, res);
    res.json({ user: sanitizeUser(user) });
  }),
);

router.post(
  "/google",
  googleAuthLimiter,
  validateBody(GoogleLoginSchema),
  asyncHandler(async (req, res) => {
    const identity = await verifyGoogleCredential(req.body.credential);
    const user = await findOrCreateGoogleUser(identity);
    await createSession(user.id, res);
    res.json({ user: sanitizeUser(user) });
  }),
);

router.post(
  "/refresh",
  asyncHandler(async (req, res) => {
    const refreshToken = req.cookies?.refresh_token;
    if (!refreshToken) {
      throw new ApiError(401, 'No refresh token. Please log in again.');
    }
    const { accessToken, userId } = await rotateSession(refreshToken, res);
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, role: true, status: true, department: true },
    });
    if (!user) {
      throw new ApiError(401, 'Account no longer exists');
    }
    res.json({ user: sanitizeUser(user as any), accessToken });
  }),
);

router.post(
  "/logout",
  asyncHandler(async (req, res) => {
    const refreshToken = req.cookies?.refresh_token;
    await revokeSession(refreshToken);
    clearAuthCookies(res);
    clearCsrfCookie(res);
    res.json({ message: "Logged out successfully" });
  }),
);

router.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json(sanitizeUser(req.user!));
  }),
);

export default router;
