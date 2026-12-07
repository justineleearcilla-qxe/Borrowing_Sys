import { Router } from "express";
import { SupportConcernStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import {
  CreateSupportConcernSchema,
  CreateSupportMessageSchema,
  UpdateSupportConcernStatusSchema,
  validateBody,
} from "../lib/validation";
import { requireAuth, requireAdmin } from "../middleware/auth";
import { rateLimit } from "../middleware/rateLimit";
import { ApiError, asyncHandler } from "../utils/http";
import { asEnum } from "../utils/validate";

const router = Router();
const statuses = ["NEW", "IN_REVIEW", "WAITING_ON_USER", "RESOLVED"] as const;

const submitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyFn: (req) => String(req.user!.id),
  message: "Too many concerns submitted. Please try again later.",
});

const replyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyFn: (req) => String(req.user!.id),
  message: "Too many replies sent. Please try again later.",
});

function parseId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) throw new ApiError(400, "Invalid concern id");
  return id;
}

function detailInclude() {
  return {
    reporter: { select: { id: true, name: true, email: true } },
    messages: {
      orderBy: { createdAt: "asc" as const },
      include: { author: { select: { id: true, name: true, role: true } } },
    },
  };
}

router.post(
  "/",
  requireAuth,
  submitLimiter,
  validateBody(CreateSupportConcernSchema),
  asyncHandler(async (req, res) => {
    const { category, subject, message } = req.body;
    const concern = await prisma.supportConcern.create({
      data: {
        userId: req.user!.id,
        category,
        subject,
        messages: {
          create: {
            authorId: req.user!.id,
            body: message,
          },
        },
      },
      include: detailInclude(),
    });
    res.status(201).json(concern);
  }),
);

router.get(
  "/mine",
  requireAuth,
  asyncHandler(async (req, res) => {
    const concerns = await prisma.supportConcern.findMany({
      where: { userId: req.user!.id },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: 100,
      include: { _count: { select: { messages: true } } },
    });
    res.json(
      concerns.map(({ _count, ...concern }) => ({
        ...concern,
        messageCount: _count.messages,
      })),
    );
  }),
);

router.get(
  "/admin",
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const rawStatus = req.query.status;
    const status =
      rawStatus === undefined || rawStatus === "ALL"
        ? undefined
        : (asEnum(rawStatus, "Status", statuses) as SupportConcernStatus);
    const concerns = await prisma.supportConcern.findMany({
      where: status ? { status } : undefined,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: 100,
      include: {
        reporter: { select: { id: true, name: true, email: true } },
        _count: { select: { messages: true } },
      },
    });
    res.json(
      concerns.map(({ _count, ...concern }) => ({
        ...concern,
        messageCount: _count.messages,
      })),
    );
  }),
);

router.get(
  "/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const concern = await prisma.supportConcern.findUnique({
      where: { id },
      include: detailInclude(),
    });
    if (!concern || (req.user!.role !== "ADMIN" && concern.userId !== req.user!.id)) {
      throw new ApiError(404, "Concern not found");
    }
    res.json(concern);
  }),
);

router.post(
  "/:id/messages",
  requireAuth,
  replyLimiter,
  validateBody(CreateSupportMessageSchema),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const concern = await prisma.supportConcern.findUnique({
      where: { id },
      select: { id: true, userId: true, subject: true, status: true },
    });
    const isAdmin = req.user!.role === "ADMIN";
    if (!concern || (!isAdmin && concern.userId !== req.user!.id)) {
      throw new ApiError(404, "Concern not found");
    }

    const { body } = req.body;
    const message = await prisma.$transaction(async (tx) => {
      const created = await tx.supportMessage.create({
        data: { concernId: id, authorId: req.user!.id, body },
        include: {
          author: { select: { id: true, name: true, role: true } },
        },
      });

      if (isAdmin) {
        await tx.notification.create({
          data: {
            userId: concern.userId,
            type: "CONCERN_REPLY",
            title: "Reply to your concern",
            body: `An administrator replied to “${concern.subject}”.`,
            link: `/my-concerns/${id}`,
          },
        });
      }
      await tx.supportConcern.update({
        where: { id },
        data: {
          updatedAt: new Date(),
          ...(!isAdmin && concern.status !== "IN_REVIEW"
            ? { status: "IN_REVIEW" }
            : {}),
        },
      });

      return created;
    });
    res.status(201).json(message);
  }),
);

router.patch(
  "/:id/status",
  requireAuth,
  requireAdmin,
  validateBody(UpdateSupportConcernStatusSchema),
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const status = req.body.status as SupportConcernStatus;
    const concern = await prisma.supportConcern.findUnique({
      where: { id },
      select: { id: true, userId: true, subject: true, status: true },
    });
    if (!concern) throw new ApiError(404, "Concern not found");
    if (concern.status === status) {
      res.json(concern);
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.supportConcern.update({
        where: { id },
        data: { status },
      });
      await tx.notification.create({
        data: {
          userId: concern.userId,
          type: "CONCERN_STATUS",
          title: "Concern status updated",
          body: `“${concern.subject}” is now ${status.replaceAll("_", " ").toLowerCase()}.`,
          link: `/my-concerns/${id}`,
        },
      });
      return result;
    });
    res.json(updated);
  }),
);

export default router;
