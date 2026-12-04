# CITYTRACE — Production Deployment, Migration & Verification Runbook

This runbook documents how to apply the Supabase Authentication, RBAC, and Admin Dashboard upgrade safely against a live **Supabase + Vercel** deployment while preserving all existing records in `public.app_state` and `issue-photos`.

---

## 1. Pre-Migration Backup & Rollback Strategy

> **Important:** The migrations in `supabase/migrations/` are **strictly non-destructive** (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, no `DROP TABLE`, no `TRUNCATE`). Your existing `public.app_state` (`issues`, `governance`) and `storage.objects` (`issue-photos`) rows remain untouched.

Before executing SQL against production:

1. In **Supabase Dashboard → Database → Backups**, verify a point-in-time snapshot or download a logical backup of `public.app_state`:
   ```sql
   select key, version, updated_at, data = '{}'::jsonb as is_empty
   from public.app_state;
   ```
2. Record the current `version` and JSON payload of `issues` and `governance` from `public.app_state` so you can restore or inspect them if needed.
3. **Rollback**:
   - Application rollback: revert to the previous Vercel deployment from the Vercel Dashboard (**Deployments → Promote / Instant Rollback**).
   - Database rollback (only if you explicitly wish to remove newly added tables): the existing `public.app_state` table and `issue-photos` bucket continue working untouched.

---

## 2. Database Migration Execution Order

Apply migrations in order using **Supabase Dashboard → SQL Editor** (or `supabase db push` if using Supabase CLI):

1. [`supabase/migrations/202612040001_profiles_and_auth_trigger.sql`](../supabase/migrations/202612040001_profiles_and_auth_trigger.sql) — creates `public.profiles`, indexes, `handle_new_auth_user()` signup trigger (forces `role = 'citizen'`), `protect_profile_security_fields()` tamper guard, `prevent_last_admin_removal()`, strict own-row RLS, and safe auth backfill.
2. [`supabase/migrations/202612040002_role_requests_and_storage.sql`](../supabase/migrations/202612040002_role_requests_and_storage.sql) — creates `public.role_requests`, partial unique pending index per user, official-department constraint, own-row RLS, and private `role-documents` storage bucket.
3. [`supabase/migrations/202612040003_admin_audit_logs.sql`](../supabase/migrations/202612040003_admin_audit_logs.sql) — creates append-only `public.admin_audit_logs`, immutability trigger (`prevent_audit_log_mutation()` blocking `UPDATE`/`DELETE`), and enables RLS with zero client policies.
4. [`supabase/migrations/202612040004_transactional_admin_rpcs.sql`](../supabase/migrations/202612040004_transactional_admin_rpcs.sql) — creates `SECURITY DEFINER SET search_path = public` transactional RPCs `review_role_request` and `admin_update_user_profile`, revokes execute from `public`/`anon`/`authenticated`, grants execute strictly to `service_role`, and notifies PostgREST (`NOTIFY pgrst, 'reload schema'`).

> **Shortcut:** To run everything in one idempotent pass (including non-destructive `public.app_state` and `issue-photos` guards), run [`supabase/migrations_consolidated.sql`](../supabase/migrations_consolidated.sql).

---

## 3. Environment Variables (Vercel & Local `.env.local`)

Ensure all of the following variables are set in **Vercel → Project Settings → Environment Variables** (Production & Preview) and in local `.env.local`:

| Variable | Visibility | Required | Notes |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Yes | Same URL as `SUPABASE_URL` (e.g. `https://<ref>.supabase.co`). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public | Yes | Supabase project `anon` key (or `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`). Needed by `@supabase/ssr` for browser/SSR session cookies. |
| `NEXT_PUBLIC_SITE_URL` | Public | Yes (Prod) | Canonical origin, e.g. `https://citytrace-nine.vercel.app` (local: `http://localhost:3000`). Used for verification & password-reset redirects. |
| `SUPABASE_URL` | Server-only | Yes | Supabase project URL. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only | Yes | Elevated Postgres/Auth/Storage key. **Never expose in client code or Git.** |
| `GEMINI_API_KEY` | Server-only | Optional | Enables live Gemini narration in `/ai-investigation`. |
| `GEMINI_MODEL` | Server-only | Optional | Model override (default `gemini-3.5-flash-lite`). |

### Deprecated / Removed Variables

- `CITYTRACE_AUTH_SECRET`: **Obsolete / removed**. Sessions are now verified cryptographic JWTs managed by Supabase Auth via `@supabase/ssr`.
- `CITYTRACE_ALLOW_DEV_DEMO_AUTH`: **Ignored in production** (`NODE_ENV=production` or `VERCEL=1` forces demo switching off).

> **Important Security Note on Persistence:** In production (`NODE_ENV=production` or `VERCEL=1`), `src/lib/db.ts` is **fail-closed**. It will never silently fall back to `/tmp` filesystem JSON files if Supabase is unreachable — affected APIs return HTTP `503` so clients can retry without data loss.

---

## 4. Supabase Auth Dashboard Configuration

In **Supabase Dashboard → Authentication**:

1. **URL Configuration → Site URL**: set to `https://citytrace-nine.vercel.app`
2. **URL Configuration → Redirect URLs**: add all of:
   - `https://citytrace-nine.vercel.app/auth/callback`
   - `https://citytrace-nine.vercel.app/reset-password`
   - `http://localhost:3000/auth/callback`
   - `http://localhost:3000/reset-password`
3. **Providers → Email**:
   - Enable Email provider.
   - Enable **Confirm email** (users must click verification links sent by Supabase Auth before signing in).
4. **MFA (Multi-Factor Authentication)**:
   - Enable **TOTP (App Authenticator)**. Admin Console (`/admin`) enforces `aal2` MFA on all administrative APIs and pages.

---

## 5. Legacy Account Migration Notice

Previous CITYTRACE releases stored accounts inside temporary local/cookie files (`citytrace-runtime-auth.json` / `citytrace_registered_users`) and shipped zero rows in `auth.users`. Because those legacy accounts did not hold real Supabase Auth credentials or UUIDs:

- All users must register cleanly via `/register` with a valid email address and confirm their email via the Supabase verification link.
- Privileged accounts (`Civic Verifier` and `Government Official`) start as `citizen` on registration, then submit an application from `/profile` for Administrator approval.

---

## 6. First-Admin Bootstrap & MFA Enrollment

No default admin credentials are shipped in code or database seeds. Promote your verified operator account using the repository bootstrap CLI:

```bash
# Option A: Promote an existing verified user registered at /register
node scripts/bootstrap-admin.mjs \
  --email your-admin@domain.com \
  --reason "Initial production administrator assignment"

# Option B: Create + verify + promote in one step (password >= 12 chars)
node scripts/bootstrap-admin.mjs \
  --email your-admin@domain.com \
  --name "CityTrace Lead Admin" \
  --create \
  --password "<StrongUniquePassword>" \
  --reason "Initial production administrator bootstrap"
```

Then enroll mandatory TOTP MFA:

1. Navigate to `https://citytrace-nine.vercel.app/admin/login`.
2. Sign in with the promoted administrator's email and password.
3. Scan the generated QR code (or copy the secret key) into your authenticator app (1Password, Google Authenticator, Authy) and submit the 6-digit TOTP code.
4. You are redirected to `/admin` with `aal2` verified session status.

---

## 7. Post-Deployment Verification Checklist & SQL Checks

Run these read-only queries in **Supabase SQL Editor** after deploying:

```sql
-- 1. Confirm existing app_state data is preserved and non-empty
select key, version, updated_at, data = '{}'::jsonb as is_empty
from public.app_state
order by key;

-- 2. Confirm new tables have RLS enabled
select schemaname, tablename, rowsecurity
from pg_tables
where schemaname = 'public'
  and tablename in ('app_state', 'profiles', 'role_requests', 'admin_audit_logs')
order by tablename;

-- 3. Confirm registered Supabase Auth users map 1:1 to public.profiles
select u.id, u.email, u.email_confirmed_at, p.role, p.account_status
from auth.users u
left join public.profiles p on p.id = u.id
order by u.created_at desc
limit 20;

-- 4. Inspect recent immutable admin audit ledger entries
select id, admin_id, action, target_type, target_id, reason, created_at
from public.admin_audit_logs
order by created_at desc
limit 20;
```

Also verify via HTTP / Browser:

- Open `/register`, create a citizen account, verify confirmation email arrives, confirm account in Supabase Auth → Users, and sign in across a fresh incognito browser window.
- Attempt `GET /admin` while unauthenticated → confirms `307` redirect to `/admin/login`.
- Sign in on `/profile` as citizen → verify role elevation form works and cannot escalate `role` directly via `PATCH /api/profile`.
- Sign in at `/admin/login` with MFA → inspect **Overview**, **Users**, **Role Approvals**, **Civic Reports**, **Audit Logs**, and **System Health** tabs.
- Verify `/admin` → **System Health** shows `healthy` across Postgres (`profiles`, `app_state`), Auth Service, and Storage buckets (`issue-photos`, `role-documents`).
