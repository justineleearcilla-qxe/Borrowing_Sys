import { rateLimit } from "./rateLimit";

const keyByIpAndUser = (req: import("express").Request) =>
  `${req.ip}:${req.user?.id ?? "anonymous"}`;

export const deskCodeIssueLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 6,
  keyFn: keyByIpAndUser,
  message: "Too many desk codes requested. Wait a few minutes before trying again.",
});

export const deskCodeVerificationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyFn: keyByIpAndUser,
  message: "Too many desk code attempts. Wait a few minutes before trying again.",
});
