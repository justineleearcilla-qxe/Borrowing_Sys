# EquipHub

EquipHub is a web-based equipment borrowing system for Camarines Sur Polytechnic Colleges (CSPC). Borrowers can browse equipment, submit borrowing requests or scheduled reservations, and track their requests. Eligible requests are approved automatically. Administrators manage users and inventory, verify in-person check-outs and returns, and view reports.

## Live deployment

- **Public frontend:** [https://equiphub-cspc.onrender.com/](https://equiphub-cspc.onrender.com/)
- **Backend:** A separate Render Web Service. Its URL is configured in the frontend as `VITE_API_URL`; do not guess or substitute the frontend URL.
- **Database:** PostgreSQL, connected privately to the backend.

Deployment flow:

```text
Borrower's browser
        |
        v
Render Static Site: https://equiphub-cspc.onrender.com/
        | VITE_API_URL
        v
Render Node/Express API  --->  PostgreSQL
        ^
        | CLIENT_ORIGIN allows the exact frontend origin
```

For service creation, environment variables, migrations, initial admin setup, and smoke tests, see [RENDER_DEPLOY.md](./RENDER_DEPLOY.md). That guide is for the independent `second-deployment` instance; confirm the target branch and Render services before following it. Never paste database URLs, passwords, or JWT secrets into documentation.

## Main capabilities

- Browse, search, and filter equipment by category and availability.
- Submit multi-item borrowing requests and date-based reservations.
- Join a waitlist when a requested reservation window is unavailable; waitlist offers hold an available slot for a limited time.
- Track borrowing and reservation status, notifications, and account penalty points.
- Administer user accounts, equipment, categories, reservations, and borrowing requests.
- Generate short-lived pickup and return codes in the borrower portal; staff use the admin checkout desk to verify the code and school ID before handoff or return.
- View dashboards and export administrative reports to Excel or PDF.
- Automatically process overdue loans, reminders, expired requests, and waitlist offers through scheduled backend jobs.

Public registration creates an active `STUDENT` account, so the borrower can sign in without administrator activation. Registration and normal login check the configured school email suffix; this does not verify mailbox ownership or a person's school identity. Administrator accounts are provisioned separately. Existing pending accounts and requests can still be handled by administrators.

Eligible borrowing requests and scheduled reservations are automatically approved when the signed-in account is active, has at least 50 borrowing credits, is not blacklisted, and the item and requested date window pass the availability checks. An unavailable item, conflicting hold, or suspended account is rejected rather than left waiting for an approval. Waitlist entries remain a separate FIFO flow: claiming an unexpired offer creates an automatically approved reservation.

Pickup and return still require an in-person desk interaction. The borrower generates a six-digit code for the exact approved request, reservation, or active loan. It expires after five minutes, can be used once, and is stored server-side as a keyed digest rather than plaintext. Generating another code revokes the previous unused code for that record. Staff must confirm the borrower's school ID; for returns, staff also record the item's condition and any notes.

## Technology

| Area | Technology |
|---|---|
| Frontend | React 18, Vite, TypeScript, Tailwind CSS |
| Backend | Node.js, Express, TypeScript |
| Database | PostgreSQL |
| Data access | Prisma |
| Authentication | JWT sessions, bcrypt password hashing, role-based authorization |
| Other services | Nodemailer, node-cron, multer, ExcelJS, PDFKit |
| Hosting | Render Static Site, Web Service, and PostgreSQL |

## Repository map

```text
backend/
  prisma/
    schema.prisma       # PostgreSQL data model and enums
    migrations/         # Committed Prisma migrations
    seed.ts             # Full local/demo seed
    seed-admin.ts       # Safe initial administrator bootstrap
    seed-catalog.ts     # Categories and demo inventory only
  src/
    app.ts              # Express middleware and API route mounting
    routes/             # Auth, inventory, loans, reservations, waitlist, etc.
    services/           # Holds, waitlist, reminders, credits, and mail
    middleware/         # Authentication, rate limiting, uploads, errors
frontend/
  public/               # Static assets served from the site root
  src/
    App.tsx             # Client-side routes and access guards
    api/                # Backend API client
    components/         # Shared layout and UI
    context/            # Authentication and cart state
    pages/              # Borrower and administrator screens
docker-compose.yml      # Local PostgreSQL, API, and web app
RENDER_DEPLOY.md        # Render deployment guide
CLAUDE.md               # Project context and documentation guidance for Claude
```

## Run locally with Docker

Requires Docker Desktop. From the repository root:

```powershell
docker compose up --build
```

Open the app at [http://localhost:8080](http://localhost:8080). The API is available at [http://localhost:4000](http://localhost:4000), and PostgreSQL is exposed on port `5432`.

The local backend container applies Prisma migrations and runs the full demo seed on startup, using its own Docker `pgdata` volume (credentials `postgres`/`postgres` in `docker-compose.yml`). That Docker database is separate from both a local PostgreSQL service configured in `backend/.env` and Render's database, and `docker-compose.yml` binds host ports `5432` and `4000`—so stop conflicting local services before running it, and pass `--build` after code changes so the containers do not serve stale builds. This seed is for local development only; it creates demo data and must not be used to initialize a production database. To stop the containers:

```powershell
docker compose down
```

To also delete the local database and uploaded-file volumes (this permanently removes local data):

```powershell
docker compose down -v
```

## Run locally without Docker

### Prerequisites

- Node.js 20 recommended (Node.js 18+ may work).
- PostgreSQL 14 or newer.

### Backend

```powershell
cd backend
npm install
Copy-Item .env.example .env
```

Edit `backend/.env` with a local PostgreSQL `DATABASE_URL` and a development-only `JWT_SECRET`. Then run:

```powershell
npm run prisma:migrate
npm run seed
npm run dev
```

The API starts at `http://localhost:4000`. The demo seed is intended only for local development.

### Frontend

In another terminal:

```powershell
cd frontend
npm install
npm run dev
```

Vite starts at `http://localhost:5173`. In local development, the frontend proxies `/api` requests to the backend. To use a different local API port, set `EQUIPHUB_API_PROXY_TARGET` before starting Vite (for example, `http://localhost:4001`).

## Configuration

Backend settings are documented in [`backend/.env.example`](./backend/.env.example). Important variables include:

- `DATABASE_URL` — PostgreSQL connection string.
- `JWT_SECRET`, `JWT_EXPIRES_IN` — token signing secret and expiry.
- `CLIENT_ORIGIN` — comma-separated exact origins permitted by CORS.
- `SCHOOL_EMAIL_DOMAIN` — email suffix accepted by registration and login.
- `LEGACY_SCHOOL_EMAIL_DOMAIN`, `LEGACY_SCHOOL_EMAIL_LOGIN_UNTIL` — optional temporary legacy login suffix; both must be configured together.
- `UPLOAD_DIR` — directory for uploaded equipment images.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` — optional email delivery configuration.

The frontend uses `VITE_API_URL` at build time in deployed environments. Set it to the backend API base URL ending in `/api`; changing it requires a frontend rebuild/redeploy. Do not commit real environment files or secrets.

## API route groups

All API routes are prefixed with `/api`.

| Route group | Purpose |
|---|---|
| `/auth` | Registration, login, and current-user profile |
| `/categories`, `/items` | Public catalog and administrator inventory management |
| `/loans` | Borrowing requests, decisions, check-outs, returns, and maintenance actions |
| `/reservations` | Date-based equipment reservations |
| `/waitlist` | Join/leave a waitlist and manage reservation offers |
| `/desk-codes` | Issue short-lived borrower pickup/return codes |
| `/notifications` | In-app notifications |
| `/credits` | Account credit and penalty information |
| `/dashboard`, `/reports` | Dashboard data and administrative reports/exports |
| `/users` | Administrator user management |

Authenticated API requests use `Authorization: Bearer <token>`. Check the route handlers and middleware for the current access rules and request/response shapes.

## Seed commands and production safety

Run these from `backend/`:

| Command | Use |
|---|---|
| `npm run seed` | Full demo seed for local development only; do not run against production |
| `npm run seed:admin` | Create the first admin and default categories for a new database |
| `npm run seed:catalog` | Add default categories and demo equipment without demo users or loans |

The admin bootstrap requires `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD`, validates the configured school domain, and refuses to create another admin if one already exists. Supply credentials only through a trusted environment; do not save them in source files or deployment logs. See [RENDER_DEPLOY.md](./RENDER_DEPLOY.md) for the production workflow.

## Useful commands

```powershell
# Backend, from backend/
npm run dev
npm run build
npm run typecheck
npm run test:workflows
npx prisma studio

# Frontend, from frontend/
npm run dev
npm run build
npm run typecheck
```

For architecture and documentation work, start with [CLAUDE.md](./CLAUDE.md) and verify behavior against the code before documenting it.

The backend integration test `npm run test:workflows` exercises registration, automatic approval, reservation pickup, waitlist claims, and desk-code enforcement. It refuses to run unless `DATABASE_URL` points to a local PostgreSQL host; use a local test database, never the Render database.
