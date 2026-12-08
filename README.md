# EquipHub

EquipHub is a web-based equipment borrowing system for Camarines Sur Polytechnic Colleges (CSPC). Borrowers can browse equipment, submit borrowing requests, and track their requests. Eligible borrowing requests are approved automatically. Administrators manage users and inventory, verify in-person check-outs and returns, and view reports.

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
- Submit multi-item borrowing requests.
- Track borrowing status, notifications, and account penalty points.
- Submit a concern from the borrower portal, follow its status and replies, and continue the conversation; administrators can reply or update the status, with in-app notifications to the borrower.
- Administer user accounts, equipment, categories, and borrowing requests.
- Generate short-lived pickup and return codes in the borrower portal; staff use the admin checkout desk to verify the code and school ID before handoff or return.
- View dashboards and export administrative reports to Excel or PDF.
- Automatically process overdue loans, reminders, and expired requests through scheduled backend jobs.

## Pages and workflows

The interface has public catalog and account pages, borrower pages for managing equipment use, and administrator pages for operating the system.

### Public pages

| Page | What it does |
|---|---|
| Equipment catalog (`/` or `/catalog`) | Browse by category, search by equipment name or code, and filter for items available now. |
| Item details (`/items/:id`) | Review equipment information and availability, then submit a borrowing request. |
| Sign in (`/login`) | Sign in with an EquipHub password or Google, when configured. |
| Create account (`/register`) | Register a borrower account. Traditional registrations await administrator approval before password sign-in. |

### Borrower pages

| Page | What it does |
|---|---|
| Dashboard (`/dashboard`) | Review active loans, items due soon, overdue items, and recent requests. |
| Borrow cart (`/cart`) | Submit requests for several items together with shared dates and purpose details. |
| My Loans (`/my-loans`) | Track active and past requests, cancel eligible requests, and generate pickup or return codes for the equipment desk. |
| Borrowing Credits (`/credits`) | Review credit score, borrowing eligibility, and penalty history. |
| My Concerns (`/my-concerns`) | Submit a concern report, follow replies and status, and continue the conversation with the equipment desk. |

### Administrator pages

| Page | What it does |
|---|---|
| Admin dashboard (`/dashboard`) | Review inventory and borrowing summaries, pending requests, due or overdue loans, and low-stock alerts. |
| Borrow Requests (`/admin/requests`) | Search and filter loan requests, then review and decide pending requests. |
| Check-out / Return (`/admin/scan`) | Find a borrower or item, verify the borrower's school ID and one-time code, and record return condition. |
| Inventory Management (`/admin/inventory`) | Add, edit, or retire equipment, monitor stock, and review borrowing history. |
| Concern Reports (`/admin/concerns`) | Review borrower reports, reply, and update report status. |
| Reports & Analytics (`/admin/reports`) | Review borrowing, department, damage, and loss data; export reports as Excel or PDF. |
| Users (`/admin/users`) | Review registrations and manage account access and borrower penalties. |

The notification bell is available throughout the signed-in layout and shows updates such as concern replies and status changes. Borrowing requests are automatically approved after account eligibility and item/date availability checks pass. Check-out and return still happen in person at the equipment desk.

Traditional registration is limited to the configured school email suffix. It creates a `PENDING` `STUDENT` account with a password; an administrator must approve the account before password sign-in is allowed. Google sign-in verifies a Google ID token, a verified email, the configured school email suffix, and the Google Workspace hosted-domain claim. A new matching Google account creates an active `STUDENT`; an existing account must already be active. These checks do not confirm school enrollment or identity beyond control of the Google Workspace account. The separate email-link registration flow remains in the code but is disabled by default; if enabled, it sends a single-use link that expires after 15 minutes and requires the user to set an EquipHub password. Administrator accounts are provisioned separately.

Eligible borrowing requests are automatically approved when the signed-in account is active, has at least 50 borrowing credits, is not blacklisted, and the item and requested date window pass the availability checks. An unavailable item, conflicting loan, or suspended account is rejected rather than left waiting for an approval.

An approved loan request that is not checked out by the end of its pickup date expires automatically and adds 1 penalty point (20 credits). An overdue return adds 2 points (40 credits). Each point removes 20 credits from the starting score of 100; borrowing actions are blocked below 50 credits, and 6 accumulated points trigger a blacklist requiring staff review. The Borrowing Credits page explains the policy and shows recorded penalty events.

Concern reports are authenticated, text-based conversations. Borrowers can view and reply to their own reports; administrators can review the queue, reply, and update report status. Admin replies and status changes create in-app notifications for the borrower. Do not include passwords or other sensitive information in a report.

Pickup and return still require an in-person desk interaction. The borrower generates a six-digit code for the exact approved request or active loan. It expires after five minutes, can be used once, and is stored server-side as a keyed digest rather than plaintext. Generating another code revokes the previous unused code for that record. Staff must confirm the borrower's school ID; for returns, staff also record the item's condition and any notes.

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

The default traditional registration flow does not require SMTP. Configure working SMTP for reminders and before enabling optional email-link registration. In local development without SMTP, an enabled email-link flow logs its link in the backend console.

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
    routes/             # Auth, inventory, loans, and other active API routes
    services/           # Loan holds, reminders, credits, and mail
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

- Node.js 22.12 or newer within the 22.x release line.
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
- `NODE_ENV` — use `production` on Render; leave unset or `development` locally.
- `JWT_SECRET`, `JWT_EXPIRES_IN` — token signing secret and expiry.
- `CSRF_SECRET` — signs CSRF tokens; production requires a unique random value of at least 32 characters.
- `CLIENT_ORIGIN` — comma-separated exact origins permitted by CORS.
- `SCHOOL_EMAIL_DOMAIN` — email suffix accepted by registration and login.
- `GOOGLE_CLIENT_ID` and `GOOGLE_HOSTED_DOMAIN` — verify Google sign-in tokens and the expected Workspace domain. The hosted domain defaults to the configured school email domain without its `@`.
- `EMAIL_LINK_REGISTRATION_ENABLED` — optional email-link registration switch; defaults to `false`.
- `LEGACY_SCHOOL_EMAIL_DOMAIN`, `LEGACY_SCHOOL_EMAIL_LOGIN_UNTIL` — optional temporary legacy login suffix; both must be configured together.
- `UPLOAD_DIR` — directory for uploaded equipment images.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` — optional email delivery configuration.

The frontend uses `VITE_API_URL` at build time in deployed environments. Set it to the backend API base URL ending in `/api`; changing it requires a frontend rebuild/redeploy. Set `VITE_GOOGLE_CLIENT_ID` to the same public OAuth web client ID as backend `GOOGLE_CLIENT_ID` to display and use Google sign-in. Do not commit real environment files or secrets.

## API route groups

All API routes are prefixed with `/api`.

| Route group | Purpose |
|---|---|
| `/auth` | Registration, login, and current-user profile |
| `/categories`, `/items` | Public catalog and administrator inventory management |
| `/loans` | Borrowing requests, decisions, check-outs, returns, and maintenance actions |
| `/desk-codes` | Issue short-lived borrower pickup/return codes |
| `/notifications` | In-app notifications |
| `/concerns` | Borrower concern reports and administrator replies/status updates |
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

The backend integration test `npm run test:workflows` exercises registration, automatic loan approval, desk-code enforcement, and concern ownership, replies, status changes, and notifications. It also verifies that the retired reservation and waitlist endpoints return 404. It refuses to run unless `DATABASE_URL` points to a local PostgreSQL host; use a local test database, never the Render database.
