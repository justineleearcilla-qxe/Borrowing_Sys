# Second Render deployment guide

This guide deploys an **independent second instance** of EquipHub from the
`second-deployment` branch in the same GitHub repository. It must not change
the existing Render services or share their database unless the owner
explicitly chooses that.

Never commit or expose secrets such as `DATABASE_URL`, `JWT_SECRET`, or SMTP
credentials. Set them in Render's Environment settings or a trusted one-time
admin-bootstrap environment.

## Order of steps

1. Review and commit the intended changes on `second-deployment`, then push it.
2. Create a separate persistent PostgreSQL database for this instance.
3. Create a new Render backend service from `second-deployment`.
4. Apply migrations, create the initial admin, and verify the backend.
5. Create a new Render Static Site from the same branch.
6. Set the exact frontend origin on the backend, then smoke-test both services.

Do not repoint the existing deployment's services to this branch. Confirm the
database provider's current persistence, backup, and pricing terms before
choosing a plan; this guide does not assume a particular provider or free tier.

## 0. Check the project first

- The backend scripts are `prisma:generate`, `prisma:deploy`, `build`,
  `start`, `seed`, `seed:admin`, and `seed:catalog`.
- The backend listens on Render's `PORT`; do not set `PORT` manually.
- CORS reads `CLIENT_ORIGIN`; set it to the second frontend's exact origin.
- The frontend reads `VITE_API_URL` at build time.
- `/api/health` returns `{"ok":true}`, but does **not** check database readiness.
- `.env` is ignored by Git. Check `git status` before committing or pushing.
- The existing `seed` script is for demo data. **Do not run it in production**:
  it creates demo users and uses a hardcoded shared password.
- Use `npm run seed:admin` only once for a new database. It requires a
  unique, school-domain admin email and a 12-character minimum password, and
  refuses to run if an admin already exists.
- To add demo categories and inventory without demo accounts or loans, run
  `npm run seed:catalog` once against this instance's database. It does not
  overwrite existing item quantities.

## 1. Database

1. Create a **new database** dedicated to this second instance. Do not point
   it at the existing deployment's database; that would share user and
   inventory data.
2. Choose a PostgreSQL provider whose current persistence and backup terms
   meet the project's needs. Free-tier terms can change.
3. Keep the connection string private. Have a recent backup before any
   migration if this is not a brand-new database.

## 2. Backend: Render Web Service

Render Dashboard > New > Web Service > connect the GitHub repo.

| Setting | Value |
|---|---|
| Runtime | Node |
| Root Directory | `backend` |
| Branch | `second-deployment` |
| Build Command | `npm ci --include=dev && npm run prisma:generate && npm run build` |
| Start Command | `npm run prisma:deploy && npm start` |
| Auto-Deploy | Off until the first deployment passes smoke tests |

`prisma:deploy` applies committed migrations; it does not create a new
migration. Keep the demo `seed` command out of the start command.

### Backend environment variables

| Variable | Value |
|---|---|
| `DATABASE_URL` | Connection string for this instance's separate PostgreSQL database |
| `JWT_SECRET` | long random string |
| `JWT_EXPIRES_IN` | e.g. `7d` |
| `CLIENT_ORIGIN` | frontend URL, no trailing slash (set in step 5) |
| `SCHOOL_EMAIL_DOMAIN` | school email domain the app checks |
| `LEGACY_SCHOOL_EMAIL_DOMAIN` | Optional legacy login suffix; leave blank to disable |
| `LEGACY_SCHOOL_EMAIL_LOGIN_UNTIL` | Required with legacy suffix; ISO timestamp with timezone |
| `UPLOAD_DIR` | Set to the mounted persistent-storage path if using a disk |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | only if the app sends emails |
| `PORT` | do not set; Render sets it |

The two `LEGACY_*` variables must either both be blank or both be valid and
configured together. Use a new strong `JWT_SECRET` for this instance. Do not
add `SEED_ADMIN_PASSWORD` to the long-lived Render environment.

### Create the initial admin

The demo seed is not safe for production. It creates sample accounts and
assigns them the known password `Password123!`; the documented
`SEED_USER_PASSWORD` variable from the earlier guide is not read by that script.

After migrations succeed, run `npm run seed:admin` **once** from an authorized
environment connected to the second database. Supply `DATABASE_URL`,
`SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, and (if different from the default)
`SCHOOL_EMAIL_DOMAIN` through a trusted temporary environment. Do not put
secrets in command arguments, source files, screenshots, or logs. Unset the
temporary values after the command. This creates the admin and default
categories, but no demo users, loans, or inventory. The bootstrap refuses to
create a second admin or overwrite an existing account.

If you want demo inventory, run `npm run seed:catalog` from an authorized
environment connected to the second database. It adds the default categories
and sample equipment without creating demo accounts or loans. New items are
created, while existing item quantities are left unchanged. Otherwise, add
inventory through the admin UI.

## 3. Test the backend

Open `https://YOUR-BACKEND.onrender.com/api/health`. Expected result: `{"ok":true}`.

If you see "Cannot GET /api/health", check that you used the backend's own
service URL. A 200 response confirms the route is reachable, not that the
database or other services are healthy; also test a database-backed API action.

## 4. Frontend: Render Static Site

Render Dashboard > New > Static Site > connect the same repo.

| Setting | Value |
|---|---|
| Root Directory | `frontend` |
| Branch | `second-deployment` |
| Build Command | `npm ci --include=dev && npm run build` |
| Publish Directory | `dist` |

Environment variable:

| Variable | Value |
|---|---|
| `VITE_API_URL` | `https://YOUR-SECOND-BACKEND.onrender.com/api` |

Vite bakes this value in at build time. If you change it, redeploy the frontend.
In the Static Site's Redirects/Rewrites settings, add a **Rewrite** from
`/*` to `/index.html` so direct navigation and refreshes of React Router paths
such as `/dashboard` work.

## 5. Connect them

Go to the **second** backend service and set `CLIENT_ORIGIN` to the exact
second frontend origin, without a trailing slash (for example
`https://your-second-site.onrender.com`). Save and wait for the backend
redeploy. Do not change the original service's CORS setting.

## 6. Test the full app

1. Open the second frontend and confirm its network requests use the second
   backend URL.
2. Refresh `/login`, `/dashboard`, and `/catalog` directly.
3. Log in using the newly provisioned admin and add an item using a default
   category.
4. Register a borrower and confirm the new `STUDENT` account can sign in
   immediately. The school email suffix is checked, but mailbox ownership is
   not verified.
5. Submit an eligible loan request and a reservation; each should be approved
   automatically when account-credit, blacklist, item-status, and date-window
   checks pass. Verify that a conflicting or ineligible request is rejected.
6. Generate a pickup code from the borrower account, then use the admin
   check-out screen to verify it and confirm the in-person school-ID check.
   Repeat for a return code and record the item's condition.
7. Test image upload only after confirming persistent storage is configured or
   accepting that uploads may be lost.
8. Check backend logs and a database-backed API action; `/api/health` alone is
   insufficient.
9. Confirm the original site and its data remain unchanged.

## Common problems

| Problem | Cause / fix |
|---|---|
| First request is slow | Check the selected plan's sleep behavior and service logs before assuming the app is broken. |
| "No matching logs" for migrations | Look in Deploys > selected deployment > Build/Deploy Logs, not Application Logs. |
| Login or API calls fail in the browser | Check CORS and URLs. `CLIENT_ORIGIN` must match the second frontend origin exactly; `VITE_API_URL` must be the second backend URL ending in `/api`. |
| Direct refresh returns 404 | Add/check the Static Site rewrite `/*` -> `/index.html`. |
| Uploaded files disappear | The backend stores files on disk. Configure persistent storage and set `UPLOAD_DIR`, or use an object-storage service; an ephemeral filesystem loses uploads. |
| Admin bootstrap refuses to run | Confirm the database URL targets the second instance and that no admin already exists. Do not bypass the guard by running the demo seed. |

## Redeploy and rollback

Redeploy only the new services from `second-deployment`, either after enabling
auto-deploy for that branch or using Manual Deploy. Recheck the frontend,
database-backed actions, and backend logs afterwards.

Rollback:
1. Roll back the affected second service to its last good deployment.
2. A code rollback does **not** reverse a database migration. Restore a
   database backup only with the database owner's approval and after assessing
   data loss.
3. Do not change or roll back the original deployment's services.

## Screenshot reminder

Never include secret values (especially `DATABASE_URL`, `JWT_SECRET`, or
admin passwords) in screenshots, reports, or logs shared with others.
