import { NextFunction, Request, Response } from 'express';
import { ApiError } from '../utils/http';
import { requireSession } from '../lib/session';
import { logAccessDenied, logRoleCheckFailure } from '../lib/securityLog';

export function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  void requireSession(req, _res, next).catch(next);
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.role !== 'ADMIN') {
    logRoleCheckFailure(req, req.user?.id ?? 0, req.user?.role ?? 'unknown', 'ADMIN');
    logAccessDenied(req, req.user?.id, 'admin_access', req.path);
    return next(new ApiError(403, 'Admin access required'));
  }
  next();
}
