# Claude project context

Use this file as a concise orientation guide when working in this repository. The implementation is the source of truth: verify behaviors in the frontend, backend routes/services, Prisma schema, migrations, and integration tests before documenting them.

## What EquipHub does

EquipHub is a React/TypeScript frontend and Express/TypeScript API backed by PostgreSQL through Prisma. It supports equipment browsing, borrowing requests, scheduled reservations, waitlists, user notifications, administrator-managed inventory and users, automated approval of eligible requests, code-verified in-person check-out/return, dashboards, and reports.

## Read these first

1. `README.md` — project overview and local setup.
2. `RENDER_DEPLOY.md` — operational Render instructions for the independent `second-deployment` instance.
3. `backend/prisma/schema.prisma` and `backend/prisma/migrations/` — persisted entities, relations, and schema history.
4. `frontend/src/App.tsx` — frontend routes and access guards.
5. `backend/src/app.ts` and `backend/src/routes/` — API route groups and middleware wiring.
6. Relevant frontend pages, backend services, seed scripts, and tests for the feature being documented.

## Verified behavior to preserve in documentation

- Public registration creates an active `STUDENT` account; newly registered users can sign in without administrator activation. Existing pending accounts remain subject to the existing admin user-approval flow.
- Registration and normal login check the configured school email suffix. This is not mailbox ownership or school-identity verification.
- The schema has a `FACULTY` enum value, but that does not mean there is a public faculty registration flow. Describe only behavior confirmed in the UI and API.
- Borrowing requests, scheduled reservations, and waitlist entries are distinct flows and data models. Do not describe them as interchangeable.
- New loan requests, reservations, and claimed waitlist offers are approved automatically only after account eligibility and item/date availability checks pass. The borrower must have an active account, at least 50 credits, and no blacklist flag. Existing pending records can still be handled by administrators.
- Borrowers generate a six-digit pickup or return code for the exact loan or reservation from their own account. Codes expire after five minutes, are single-use, and are stored as keyed digests. Reissuing a code revokes its previous unused code. The admin checkout/return API also requires staff confirmation of the borrower's school ID; return processing requires a condition-check confirmation and records the outcome/note.
- `seed.ts` is a full local/demo seed. `seed-admin.ts` bootstraps the first administrator, and `seed-catalog.ts` adds categories and sample inventory without demo users or loans. Never recommend the full demo seed for production.
- The Docker backend starts by applying migrations and running the Prisma demo seed against its own `pgdata` Postgres container (separate from any host-installed PostgreSQL pointed to by `backend/.env` and separate from Render's database). Docker containers must be rebuilt (`docker compose up --build`) to reflect local source changes, and Render only reflects changes after they are committed, pushed, and deployed. Render's Node-service instructions override this behavior with explicit commands; follow `RENDER_DEPLOY.md` for that deployment.

## Architecture map

- Frontend route guards and route table: `frontend/src/App.tsx`
- Frontend API calls: `frontend/src/api/`
- Borrower/admin screens: `frontend/src/pages/` and `frontend/src/pages/admin/`
- Express app and mounted route groups: `backend/src/app.ts`
- Authorization, validation, serialization, and error handling: `backend/src/middleware/` and `backend/src/utils/`
- Business logic: `backend/src/services/`
- Code issuance and redemption: `backend/src/routes/deskCodes.ts`, `backend/src/services/deskCode.ts`, and the checkout/return handlers in `backend/src/routes/loans.ts` and `backend/src/routes/reservations.ts`
- Database model: `backend/prisma/schema.prisma`
- Local container configuration: `docker-compose.yml`, `backend/Dockerfile`, and `frontend/Dockerfile`

## Render deployment context

The public frontend URL recorded by the project owner is `https://equiphub-cspc.onrender.com/`. The backend has a separate Render service URL; do not infer it from the frontend hostname. The frontend's `VITE_API_URL` must point to the backend API and end in `/api`; the backend's `CLIENT_ORIGIN` must match the frontend origin exactly.

Use this deployment sketch when a concise Render overview is needed:

```text
Browser
  -> Render Static Site: https://equiphub-cspc.onrender.com/
  -> Render Node/Express API: configured by VITE_API_URL
  -> PostgreSQL
```

`RENDER_DEPLOY.md` describes an independent deployment on the `second-deployment` branch. Do not change branches, service URLs, environment variables, databases, or production data as part of a documentation-only task. Do not include secrets or real credentials in docs or screenshots.

## When asked to document the system

1. Confirm the intended audience and deliverable. If asked for full system documentation, use `SYSTEM_DOCUMENTATION.md` unless the user specifies another location.
2. Trace each documented feature from its UI through its API route and business logic to the relevant Prisma models. Confirm permissions and state transitions rather than inferring them from labels or enum names.
3. Cover the system purpose, roles, key workflows, architecture, data model, API groups, local setup, configuration, deployment, operational limitations, and verification/test commands at a level appropriate to the audience.
4. Keep `README.md` as the entry point, `RENDER_DEPLOY.md` as the deployment runbook, and detailed functional/technical documentation in the requested system-documentation file. Link between docs instead of copying long procedures.
5. Clearly label unknown or environment-specific facts (such as the backend Render URL); ask the owner rather than inventing them.
6. Make documentation-only changes unless implementation changes are explicitly requested. Do not run deployment, seed, migration, or destructive database commands.

## Workflow verification

- Run `cd backend; npm run test:workflows` for local API integration coverage of registration, eligibility/availability, automatic approvals, waitlist claims, single-use/expired codes, and staff identity/condition confirmations.
- This test is intentionally restricted to a local PostgreSQL host and creates/cleans only its uniquely named test records. Never point it at Render or production data.
- A new Prisma migration must be deployed before the backend code that uses it. Follow `RENDER_DEPLOY.md`; its Render startup command applies committed migrations and does not run the demo seed.
