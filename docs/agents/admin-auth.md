---
type: Decision Record
title: api-v2 Sign-in, Sessions and Admin Access
description: How api-v2 signs users in (ported bcrypt logins), keeps sessions (opaque token, hashed in MariaDB), guards admin endpoints, protects against CSRF and password guessing, and how the users table changes.
tags: [api-v2, auth, security, admin, agents]
timestamp: 2026-12-13T00:00:00Z
---

# api-v2 Sign-in, Sessions and Admin Access

The v2 admin (Issue #75) needs sign-in in api-v2. This records how it
works. WildApricot sign-in (#44) comes later and uses the same users
table and sessions.

## Users table

One `users` table for everyone who can sign in (#75, "Users and
admins"). The columns #75 lists are added to today's table in
`db/migrations/2026_12_13_2_users_for_v2_admin.sql`:

- `display_name`, `callsign`, `wildapricot_contact_id` (unique),
  `is_admin`, `created_at`, `last_login_at`, `disabled_at`.
- `username` becomes unique.
- **Existing rows get `is_admin = 1`**: every current account is an admin.
  New rows default to `0`.
- **`password` keeps its name for now.** frontend-v1's `admin/login.php`
  reads it, and v1 admin stays live until the v2 admin replaces it. It's
  renamed to `password_hash`, and made nullable with #75's
  `CHECK (password_hash IS NOT NULL OR wildapricot_contact_id IS NOT NULL)`,
  in the release that retires the v1 admin pages.

## Passwords

- bcrypt, through `bcryptjs` (pure JavaScript, so the slim Node image
  needs no build tools). It verifies the `$2y$` hashes PHP's
  `password_hash` wrote, so existing admins keep their passwords (#75).
- New hashes are written with the `$2y$` prefix and cost 12, so PHP's
  `password_verify` (v1's login) accepts them too while both admins run.
  The hash bytes are the same as `$2b$`; only the label differs.
- Minimum length 12 for passwords set through api-v2. No other
  composition rules.

## Sessions

- Sign-in creates a random 32-byte token. The browser gets it in a cookie;
  the database stores only its SHA-256 (`user_session.token_hash`). A
  leaked database copy can't be replayed as a session.
- **Stored in MariaDB, not in memory**, so a redeploy doesn't sign anyone
  out and no signing secret has to be configured.
- Cookie `amsat_session`: `HttpOnly`, `Secure`, `SameSite=Strict`,
  `Path=/`. Over plain http (local development only) `Secure` is left off,
  following `SITE_URL`'s scheme.
- Sessions expire 12 hours after sign-in, or 2 hours after last use,
  whichever comes first. Sign-out deletes the row. Disabling a user or
  removing their admin rights deletes their sessions too, so it takes
  effect at once.

## Admin endpoints and the feature flag

- Everything under `/api/v2/admin/` requires a signed-in user with
  `is_admin = 1` and `disabled_at IS NULL`: 401 without a valid session,
  403 for a signed-in non-admin. These checks run in `onRequest` hooks,
  before the body is validated, so a signed-out caller learns nothing
  about what an endpoint accepts.
- Unknown body fields are rejected (400), not silently dropped, so a typo
  like `isAdmin` can't look like a successful change. This is set for all
  of api-v2 (`removeAdditional: false`).
- **No feature flag.** The sign-in and admin routes are always on. They
  were behind an `ADMIN_ENABLED` flag while the users migration was
  pending; it was removed (Matt, 2026-12-18) so no switch is left lying
  around. The PR that removed it merged only after
  `2026_12_13_2_users_for_v2_admin.sql` had run in production.

## CSRF and password guessing

- **CSRF:** `SameSite=Strict` keeps the cookie off cross-site requests. As
  a second layer, every state-changing request (`POST`, `PATCH`, `PUT`,
  `DELETE`) must carry an `Origin` header equal to `SITE_URL`; requests
  without one, or from another origin, get 403. Browsers always send
  `Origin` on these requests.
- **Sign-in is rate-limited** per client address (10 attempts a minute) and
  failures are logged. Sign-in failures always say "username or password
  is incorrect", whether or not the user exists, and a disabled user gets
  the same answer.
- Client addresses come from `X-Forwarded-For`, which Traefik sets. The
  container is only reachable through Traefik, so the header can be
  trusted (`trustProxy`).

## Safeguards (#75)

An admin can't remove their own admin rights or disable themselves, and
the last enabled admin can't be demoted or disabled. The API enforces
this, not only the UI, so the admin can't be locked out.

## Not decided here

- WildApricot sign-in (#44): adds a second way in, the same session.
- Password reset by email: none for now. An admin sets a new password on
  the Users page.
