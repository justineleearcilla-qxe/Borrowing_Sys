import { DeskCodeAction } from "@prisma/client";
import { Router } from "express";
import { deskCodeIssueLimiter } from "../middleware/deskCodeRateLimit";
import { requireAuth } from "../middleware/auth";
import { issueLoanDeskCode, issueReservationDeskCode } from "../services/deskCode";
import { asyncHandler } from "../utils/http";
import { asInt } from "../utils/validate";

const router = Router();

function parseId(raw: string, label: string): number {
  return asInt(raw, label, { min: 1 })!;
}

router.post(
  "/loans/:id/checkout",
  requireAuth,
  deskCodeIssueLimiter,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, "Request id");
    const issued = await issueLoanDeskCode(
      req.user!.id,
      id,
      DeskCodeAction.CHECKOUT,
    );
    res.setHeader("Cache-Control", "no-store").status(201).json(issued);
  }),
);

router.post(
  "/loans/:id/return",
  requireAuth,
  deskCodeIssueLimiter,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, "Loan id");
    const issued = await issueLoanDeskCode(
      req.user!.id,
      id,
      DeskCodeAction.RETURN,
    );
    res.setHeader("Cache-Control", "no-store").status(201).json(issued);
  }),
);

router.post(
  "/reservations/:id/checkout",
  requireAuth,
  deskCodeIssueLimiter,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id, "Reservation id");
    const issued = await issueReservationDeskCode(req.user!.id, id);
    res.setHeader("Cache-Control", "no-store").status(201).json(issued);
  }),
);

export default router;