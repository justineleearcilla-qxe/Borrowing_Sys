import { NextFunction, Request, RequestHandler, Response } from 'express'

export class ApiError extends Error {
  public details?: unknown;
  constructor(public status: number, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.details = details
  }
}

export const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    void fn(req, res, next).catch(next)
  }
