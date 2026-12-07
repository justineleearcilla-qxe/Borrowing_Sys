/**
 * Security event logging.
 *
 * Logs security-relevant events (failed logins, access denials, role-check
 * failures, password changes, etc.) to the server log. Never logs passwords,
 * tokens, or other secrets.
 */

import { Request } from 'express';

interface SecurityEventData {
  [key: string]: string | number | boolean | undefined;
}

export function logSecurityEvent(
  event: string,
  req: Request | null,
  data: SecurityEventData = {},
): void {
  const timestamp = new Date().toISOString();
  const ip = req?.ips?.[0] ?? req?.ip ?? req?.socket?.remoteAddress ?? 'unknown';
  const userAgent = req?.headers['user-agent'] ?? 'unknown';

  const logEntry = {
    timestamp,
    event,
    ip,
    userAgent,
    ...data,
  };

  // Never log passwords or tokens - they are never passed into `data`.
  console.error(JSON.stringify({ level: 'security', ...logEntry }));
}

/**
 * Log a failed authentication attempt (login/register/password reset).
 * Does not reveal whether the email exists.
 */
export function logAuthFailure(
  event: 'login_failure' | 'register_failure' | 'password_reset_failure',
  req: Request,
  email: string,
  reason: string,
): void {
  logSecurityEvent(event, req, {
    email,
    reason,
  });
}

/**
 * Log an access denial (403) — includes the user's id if available.
 */
export function logAccessDenied(
  req: Request,
  userId: number | undefined,
  action: string,
  resource: string,
): void {
  logSecurityEvent('access_denied', req, {
    userId,
    action,
    resource,
  });
}

/**
 * Log a role-check failure (non-admin accessing admin route).
 */
export function logRoleCheckFailure(
  req: Request,
  userId: number,
  userRole: string,
  requiredRole: string,
): void {
  logSecurityEvent('role_check_failure', req, {
    userId,
    userRole,
    requiredRole,
  });
}

/**
 * Log a password change (for audit).
 */
export function logPasswordChange(
  req: Request,
  userId: number,
): void {
  logSecurityEvent('password_change', req, {
    userId,
  });
}