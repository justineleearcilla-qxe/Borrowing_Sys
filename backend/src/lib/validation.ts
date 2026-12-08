import { z, ZodError } from 'zod';
import { Request, Response, NextFunction } from 'express';
import { ApiError } from '../utils/http';

/**
 * Zod schemas for validating request bodies on every state-changing endpoint.
 * All schemas reject unknown fields (`.strict()`) to prevent mass-assignment
 * and unexpected-field injection.
 */

// Common reusable pieces
const emailSchema = z
  .string()
  .trim()
  .email('Invalid email address')
  .toLowerCase()
  .max(254, 'Email must be 254 characters or fewer');

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be 128 characters or fewer');

const nameSchema = z.string().trim().min(2, 'Name must be at least 2 characters').max(120, 'Name must be 120 characters or fewer');

const departmentSchema = z.string().max(80, 'Department must be 80 characters or fewer').optional();

const purposeSchema = z.string().min(5, 'Purpose must be at least 5 characters').max(300, 'Purpose must be 300 characters or fewer');

const idParamSchema = z.string().refine(
  (val) => {
    const n = Number(val);
    return Number.isInteger(n) && n > 0;
  },
  { message: 'Invalid id' }
);

/**
 * POST /api/auth/register
 */
export const RegisterSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  department: departmentSchema,
}).strict();

/**
 * POST /api/auth/register/traditional
 */
export const TraditionalRegisterSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  department: departmentSchema,
}).strict();

/**
 * POST /api/auth/register/verify
 */
export const CompleteRegistrationSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/, 'Invalid verification token'),
  password: passwordSchema,
}).strict();

/**
 * POST /api/auth/login
 */
export const LoginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required'),
}).strict();

/**
 * POST /api/auth/google
 */
export const GoogleLoginSchema = z.object({
  credential: z.string().min(1, 'Google credential is required').max(8192),
}).strict();

/**
 * POST /api/loans (single item request)
 */
export const CreateLoanSchema = z.object({
  itemId: z.coerce.number().int().positive('Equipment must be a valid id'),
  quantity: z.coerce.number().int().min(1, 'Quantity must be at least 1').max(500, 'Quantity must be 500 or fewer').default(1),
  purpose: purposeSchema,
  dateNeeded: z.string().transform((val) => new Date(val)),
  returnDate: z.string().transform((val) => new Date(val)),
}).strict();

/**
 * POST /api/loans/batch (cart checkout)
 */
export const CreateBatchLoanSchema = z.object({
  items: z.array(
    z.object({
      itemId: z.coerce.number().int().positive(),
      quantity: z.coerce.number().int().min(1).max(500),
    })
  ).min(1, 'Add at least one item to your cart').max(25, 'A cart can hold at most 25 items'),
  purpose: purposeSchema,
  dateNeeded: z.string().transform((val) => new Date(val)),
  returnDate: z.string().transform((val) => new Date(val)),
}).strict();

/**
 * PATCH /api/loans/:id/decide
 */
export const DecideLoanSchema = z.object({
  action: z.enum(['approve', 'reject']),
  remarks: z.string().max(300, 'Remarks must be 300 characters or fewer').optional().nullable(),
}).strict();

/**
 * PATCH /api/reservations/:id/decide
 */
export const DecideReservationSchema = z.object({
  action: z.enum(['approve', 'reject']),
  remarks: z.string().max(300, 'Remarks must be 300 characters or fewer').optional().nullable(),
}).strict();

/**
 * POST /api/reservations
 */
export const CreateReservationSchema = z.object({
  itemId: z.coerce.number().int().positive(),
  quantity: z.coerce.number().int().min(1).max(500).default(1),
  reservationDate: z.string().date(),
  pickupTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'Pickup time must be a valid 24-hour time (HH:MM)').optional().nullable(),
  returnDate: z.string().date(),
  purpose: purposeSchema,
}).strict();

/**
 * POST /api/items
 */
export const CreateItemSchema = z.object({
  name: z.string().min(2, 'Item name must be at least 2 characters').max(120, 'Item name must be 120 characters or fewer'),
  description: z.string().max(2000, 'Description must be 2000 characters or fewer').optional().nullable(),
  categoryId: z.coerce.number().int().positive('Valid category is required'),
  totalQuantity: z.coerce.number().int().min(0, 'Total quantity must be a non-negative integer').max(100000, 'Total quantity must be 100000 or fewer').default(1),
  availableQuantity: z.coerce.number().int().min(0, 'Available quantity must be a non-negative integer').max(100000, 'Available quantity must be 100000 or fewer').optional(),
  lowStockThreshold: z.coerce.number().int().min(0, 'Low-stock threshold must be between 0 and 100000').max(100000, 'Low-stock threshold must be between 0 and 100000').default(1),
  condition: z.enum(['NEW', 'GOOD', 'DAMAGED']).default('GOOD'),
  status: z.enum(['AVAILABLE', 'MAINTENANCE', 'RETIRED']).default('AVAILABLE'),
  department: z.string().max(80, 'Department must be 80 characters or fewer').optional().nullable(),
}).strict();

/**
 * PUT /api/items/:id - partial update, all optional
 */
export const UpdateItemSchema = z.object({
  name: z.string().min(2, 'Item name must be at least 2 characters').max(120, 'Item name must be 120 characters or fewer').optional(),
  description: z.string().max(2000, 'Description must be 2000 characters or fewer').optional().nullable(),
  categoryId: z.coerce.number().int().positive().optional(),
  totalQuantity: z.coerce.number().int().min(0).max(100000).optional(),
  availableQuantity: z.coerce.number().int().min(0).max(100000).optional(),
  lowStockThreshold: z.coerce.number().int().min(0).max(100000).optional(),
  condition: z.enum(['NEW', 'GOOD', 'DAMAGED']).optional(),
  status: z.enum(['AVAILABLE', 'MAINTENANCE', 'RETIRED']).optional(),
  department: z.string().max(80, 'Department must be 80 characters or fewer').optional().nullable(),
}).strict();

/**
 * POST /api/concerns
 */
export const CreateSupportConcernSchema = z.object({
  category: z.enum(['ACCOUNT', 'BORROWING', 'EQUIPMENT', 'OTHER']),
  subject: z.string().trim().min(4, 'Subject must be at least 4 characters').max(120, 'Subject must be 120 characters or fewer'),
  message: z.string().trim().min(10, 'Details must be at least 10 characters').max(5000, 'Details must be 5000 characters or fewer'),
}).strict();

/**
 * POST /api/concerns/:id/messages
 */
export const CreateSupportMessageSchema = z.object({
  body: z.string().trim().min(1, 'Reply cannot be empty').max(5000, 'Reply must be 5000 characters or fewer'),
}).strict();

/**
 * PATCH /api/concerns/:id/status
 */
export const UpdateSupportConcernStatusSchema = z.object({
  status: z.enum(['NEW', 'IN_REVIEW', 'WAITING_ON_USER', 'RESOLVED']),
}).strict();

/**
 * Empty body schema for endpoints with no body
 */
export const EmptyBodySchema = z.object({}).strict();

/**
 * Validation middleware factory. Validates `req.body` against a Zod schema.
 * On failure, throws a 400 ApiError with field-level details (no raw schema
 * internals leaked to the client).
 */
export function validateBody(schema: z.ZodSchema) {
  return (req: Request, res: Response, next: NextFunction): void => {
    try {
      req.body = schema.parse(req.body);
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        const issues = err.issues.map((i) => ({
          field: i.path.join('.'),
          message: i.message,
        }));
        throw new ApiError(400, 'Validation failed', issues);
      }
      throw err;
    }
  };
}

/**
 * Validation middleware for path parameters (e.g. /api/loans/:id).
 * Validates `req.params` against a Zod schema.
 */
export function validateParams<T extends Request['params']>(schema: z.ZodType<T>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    try {
      req.params = schema.parse(req.params);
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        const issues = err.issues.map((i) => ({
          field: i.path.join('.'),
          message: i.message,
        }));
        throw new ApiError(400, 'Invalid parameters', issues);
      }
      throw err;
    }
  };
}

/**
 * Validation middleware for query parameters.
 * Validates `req.query` against a Zod schema.
 */
export function validateQuery(schema: z.ZodSchema) {
  return (req: Request, res: Response, next: NextFunction): void => {
    try {
      req.query = schema.parse(req.query) as Record<string, string | string[]>;
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        const issues = err.issues.map((i) => ({
          field: i.path.join('.'),
          message: i.message,
        }));
        throw new ApiError(400, 'Invalid query parameters', issues);
      }
      throw err;
    }
  };
}