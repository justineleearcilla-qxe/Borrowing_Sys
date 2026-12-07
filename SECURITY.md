# Security

## Authentication & Sessions
- **httpOnly Cookie Sessions:** Access and refresh tokens are stored in `httpOnly` cookies rather than `localStorage`. Local development uses `SameSite=Lax`; production uses `SameSite=None; Secure` for the separate Render frontend/API origins.
- **Session Rotation & Timeouts:** Refresh tokens rotate on use (`rotateSession`), with a 30-minute idle timeout (`IDLE_TIMEOUT_MS`) and 8-hour absolute timeout (`ABSOLUTE_TIMEOUT_MS`). Changing a password invalidates prior sessions via `passwordChangedAt`.
- **Password Policy:** Registration requires `zxcvbn` score `>= 3` and hashes passwords with `bcryptjs` (cost 12).
- **Rate Limiting & Lockout:** Auth endpoints are rate-limited per IP and per account (5 failed login attempts trigger a 15-minute lockout with generic error messages and `Retry-After`).
- **Google sign-in:** The backend verifies the ID token against `GOOGLE_CLIENT_ID` and requires a verified email matching `SCHOOL_EMAIL_DOMAIN` and the Google Workspace `hd` claim. This confirms control of a matching Workspace account, not school enrollment. New matching accounts become active `STUDENT` accounts; existing accounts must already be active.
- **Traditional registration:** The default flow creates a pending account and requires administrator approval before password sign-in. The separate email-link registration flow is disabled by default; enabling it requires working SMTP in production, and its one-time links expire after 15 minutes.

## CSRF, Validation & Logging
- **CSRF Protection:** All state-changing `/api` requests require a signed double-submit CSRF token and an allowed `Origin` when the browser supplies one. The frontend obtains the token from `GET /api/auth/csrf` and keeps it in memory; the cookie is `HttpOnly`. Production requires a unique `CSRF_SECRET` of at least 32 characters.
- **Input Validation:** Request bodies, params, and queries are validated with `zod` (`backend/src/lib/validation.ts`).
- **Security Logging:** Auth failures, access denials, role check failures, and password changes are logged via `backend/src/lib/securityLog.ts` without logging passwords or tokens.
- **Concern Reports:** Borrowers can access only their own concerns; administrator queue and status routes require the admin role. Concern submissions and replies are rate-limited per account, and conversation messages are plain text with no attachment support.

## Deployment Checklist
- Rotate `JWT_SECRET` and `CSRF_SECRET` in production (never reuse dev secrets).
- Set `NODE_ENV=production`, `CLIENT_ORIGIN`, and `SMTP_*` environment variables on Render.
- Separate Render origins require cross-site cookies. Some browsers block third-party cookies; use same-site custom domains or a same-origin API proxy if those users cannot sign in.
- Run `npm run prisma:deploy` before starting the updated backend.
