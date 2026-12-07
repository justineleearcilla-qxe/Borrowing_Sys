import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { ApiError } from '../utils/http';

/**
 * CSRF protection using the double-submit cookie pattern.
 *
 * - The token endpoint sets a signed cookie and returns its random token in
 *   JSON so a separate-origin frontend can keep it in memory.
 * - On every state-changing request (POST/PUT/PATCH/DELETE), the client must
 *   send an `X-CSRF-Token` header whose value matches the cookie.
 * * The token is a random value signed with HMAC using CSRF_SECRET so the
 *   server can detect tampering without server-side storage.
 *
 * Reference: OWASP CSRF Prevention Cheat Sheet - Double Submit Cookie.
 */

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
function generateToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

function signToken(token: string): string {
  return crypto.createHmac('sha256', env.CSRF_SECRET).update(token).digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyToken(token: string, signature: string): boolean {
  return safeEqual(signToken(token), signature);
}

export function readCsrfToken(cookie: unknown): string | null {
  if (typeof cookie !== 'string') return null;
  const dot = cookie.lastIndexOf('.');
  if (dot <= 0) return null;

  const token = cookie.slice(0, dot);
  const signature = cookie.slice(dot + 1);
  if (!/^[a-f0-9]{48}$/.test(token) || !/^[a-f0-9]{64}$/.test(signature)) {
    return null;
  }
  return verifyToken(token, signature) ? token : null;
}

/**
 * Sets the CSRF cookie. The raw token is returned separately by the CSRF
 * bootstrap endpoint and is never exposed through document.cookie.
 */
export function setCsrfCookie(res: Response): string {
  const token = generateToken();
  const signature = signToken(token);
  const cookieValue = `${token}.${signature}`;

  const isProd = env.NODE_ENV === 'production';
  res.cookie('csrf_token', cookieValue, {
    httpOnly: true,
    sameSite: isProd ? 'none' : 'lax',
    secure: isProd,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  });

  return token;
}

/**
 * Clears the CSRF cookie (called on logout).
 */
export function clearCsrfCookie(res: Response): void {
  res.clearCookie('csrf_token', { path: '/' });
}

/**
 * Middleware: validates CSRF token on state-changing requests.
 * Skips GET/HEAD/OPTIONS. Requires X-CSRF-Token header matching the
 * csrf_token cookie value.
 */
export function csrfProtection(req: Request, res: Response, next: NextFunction): void {
  if (!STATE_CHANGING_METHODS.has(req.method)) return next();

  const origin = req.get('origin');
  if (origin) {
    const allowedOrigins = env.CLIENT_ORIGIN.split(',').map((value) => value.trim());
    if (!allowedOrigins.includes(origin)) {
      throw new ApiError(403, 'Request origin is not allowed');
    }
  }

  const cookie = req.cookies?.csrf_token;
  const header = req.headers['x-csrf-token'];

  if (!cookie || !header || typeof header !== 'string') {
    throw new ApiError(403, 'CSRF token missing');
  }

  const token = readCsrfToken(cookie);
  if (!token) {
    throw new ApiError(403, 'CSRF token invalid');
  }

  if (!safeEqual(token, header)) {
    throw new ApiError(403, 'CSRF token mismatch');
  }

  next();
}