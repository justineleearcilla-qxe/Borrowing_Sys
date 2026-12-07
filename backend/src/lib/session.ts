import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { prisma } from './prisma';
import { ApiError } from '../utils/http';

const ACCESS_TOKEN_TTL_MS = Number(env.ACCESS_TOKEN_TTL_MS ?? 15 * 60 * 1000);
const REFRESH_TOKEN_TTL_MS = Number(env.REFRESH_TOKEN_TTL_MS ?? 7 * 24 * 60 * 60 * 1000);
const IDLE_TIMEOUT_MS = Number(env.IDLE_TIMEOUT_MS ?? 30 * 60 * 1000);
const ABSOLUTE_TIMEOUT_MS = Number(env.ABSOLUTE_TIMEOUT_MS ?? 8 * 60 * 60 * 1000);

const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: env.NODE_ENV === 'production' ? 'none' as const : 'lax' as const,
  secure: env.NODE_ENV === 'production',
  path: '/',
} as const;

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export { hashToken };

function generateAccessToken(userId: number, jti: string): string {
  return jwt.sign({ sub: userId, jti }, env.JWT_SECRET, {
    expiresIn: `${Math.floor(ACCESS_TOKEN_TTL_MS / 1000)}s`,
  } as jwt.SignOptions);
}

/**
 * Creates a new session for a user: issues a short-lived access token and a
 * long-lived refresh token. Both are set as httpOnly cookies.
 */
export async function createSession(
  userId: number,
  res: Response,
): Promise<{ accessToken: string }> {
  const jti = crypto.randomBytes(16).toString('hex');
  const accessToken = generateAccessToken(userId, jti);

  const refreshToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(refreshToken);

  const now = new Date();
  const expiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

  await prisma.session.create({
    data: {
      userId,
      tokenHash,
      accessJti: jti,
      expiresAt,
      lastUsedAt: now,
    },
  });

  res.cookie('access_token', accessToken, {
    ...COOKIE_OPTIONS,
    maxAge: ACCESS_TOKEN_TTL_MS,
  });
  res.cookie('refresh_token', refreshToken, {
    ...COOKIE_OPTIONS,
    maxAge: REFRESH_TOKEN_TTL_MS,
  });

  return { accessToken };
}

/**
 * Rotates a refresh token: validates the current refresh token, revokes it,
 * and issues a new access + refresh token pair.
 */
export async function rotateSession(
  refreshToken: string,
  res: Response,
): Promise<{ accessToken: string; userId: number }> {
  const tokenHash = hashToken(refreshToken);

  const session = await prisma.session.findFirst({
    where: { tokenHash },
    include: { user: true },
  });

  if (!session || session.revokedAt !== null) {
    throw new ApiError(401, 'Invalid or revoked session');
  }

  const now = new Date();

  if (now.getTime() - session.createdAt.getTime() > ABSOLUTE_TIMEOUT_MS) {
    await prisma.session.update({
      where: { id: session.id },
      data: { revokedAt: now },
    });
    throw new ApiError(401, 'Session expired. Please log in again.');
  }

  if (now.getTime() - session.lastUsedAt.getTime() > IDLE_TIMEOUT_MS) {
    await prisma.session.update({
      where: { id: session.id },
      data: { revokedAt: now },
    });
    throw new ApiError(401, 'Session expired due to inactivity. Please log in again.');
  }

  await prisma.session.update({
    where: { id: session.id },
    data: { revokedAt: now },
  });

  const jti = crypto.randomBytes(16).toString('hex');
  const newAccessToken = generateAccessToken(session.userId, jti);

  const newRefreshToken = crypto.randomBytes(32).toString('hex');
  const newTokenHash = hashToken(newRefreshToken);
  const newExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

  await prisma.session.create({
    data: {
      userId: session.userId,
      tokenHash: newTokenHash,
      accessJti: jti,
      expiresAt: newExpiresAt,
      lastUsedAt: now,
    },
  });

  res.cookie('access_token', newAccessToken, {
    ...COOKIE_OPTIONS,
    maxAge: ACCESS_TOKEN_TTL_MS,
  });
  res.cookie('refresh_token', newRefreshToken, {
    ...COOKIE_OPTIONS,
    maxAge: REFRESH_TOKEN_TTL_MS,
  });

  return { accessToken: newAccessToken, userId: session.userId };
}

/**
 * Revokes a session (logout). No-op if the token is already invalid.
 */
export async function revokeSession(refreshToken?: string): Promise<void> {
  if (!refreshToken) return;
  const tokenHash = hashToken(refreshToken);
  await prisma.session.updateMany({
    where: { tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/**
 * Revokes ALL sessions for a user (e.g. on password change).
 */
export async function revokeAllSessionsForUser(userId: number): Promise<void> {
  await prisma.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/**
 * Clears both auth cookies from the response.
 */
export function clearAuthCookies(res: Response): void {
  res.clearCookie('access_token', { path: '/' });
  res.clearCookie('refresh_token', { path: '/' });
}

/**
 * Express middleware: verifies the access_token cookie, checks the session
 * is still valid, and attaches the user to `req.user`.
 * Updates lastUsedAt on every successful request for idle timeout tracking.
 */
export async function requireSession(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const accessToken = req.cookies?.access_token;
  if (!accessToken) {
    throw new ApiError(401, 'Authentication required');
  }

  let payload: { sub: number; jti: string };
  try {
    const verified = jwt.verify(accessToken, env.JWT_SECRET, {
      algorithms: ['HS256'],
    } as jwt.VerifyOptions);
    payload = verified as unknown as { sub: number; jti: string };
  } catch {
    throw new ApiError(401, 'Invalid or expired session. Please log in again.');
  }

  const session = await prisma.session.findFirst({
    where: {
      userId: payload.sub,
      accessJti: payload.jti,
      revokedAt: null,
    },
  });

  if (!session) {
    throw new ApiError(401, 'Session not found or revoked. Please log in again.');
  }

  const now = new Date();
  if (now.getTime() - session.createdAt.getTime() > ABSOLUTE_TIMEOUT_MS) {
    await prisma.session.update({
      where: { id: session.id },
      data: { revokedAt: now },
    });
    throw new ApiError(401, 'Session expired. Please log in again.');
  }

  if (now.getTime() - session.lastUsedAt.getTime() > IDLE_TIMEOUT_MS) {
    await prisma.session.update({
      where: { id: session.id },
      data: { revokedAt: now },
    });
    throw new ApiError(401, 'Session expired due to inactivity. Please log in again.');
  }

  await prisma.session.update({
    where: { id: session.id },
    data: { lastUsedAt: now },
  });

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
  });
  if (!user) {
    throw new ApiError(401, 'Account no longer exists');
  }
  if (user.status !== 'ACTIVE') {
    throw new ApiError(403, 'This account is not active.');
  }
  if (user.passwordChangedAt && session.createdAt < user.passwordChangedAt) {
    await prisma.session.update({
      where: { id: session.id },
      data: { revokedAt: now },
    });
    throw new ApiError(401, 'Password changed. Please log in again.');
  }

  req.user = user;
  next();
}