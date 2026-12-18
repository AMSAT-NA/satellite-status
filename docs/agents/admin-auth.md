---
type: Decision Record
title: api-v2 Sign-in, Sessions and Admin Access
description: How api-v2 signs users in (passkeys only, with one-time enrollment links and a break-glass command), keeps sessions (opaque token, hashed in MariaDB), guards admin endpoints, protects against CSRF and guessing, and how the users table changes.
tags: [api-v2, auth, security, admin, agents]
timestamp: 2026-12-18T00:00:00Z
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
- **`password` is v1's only.** frontend-v1's `admin/login.php` reads it,
  and v1 admin stays live until the v2 admin replaces it. api-v2 never
  reads it. Users api-v2 adds get `!`, which is never a valid hash, so
  they can't sign in to v1. The column is dropped in the release that
  retires the v1 admin pages (DB iteration 5).

## Passkeys only (Matt, 2026-12-18)

api-v2 has no passwords and no email sign-in. People sign in with a
passkey (WebAuthn): a key pair their phone, computer or security key
keeps and unlocks with a fingerprint, face or PIN. Why:

- Can't be phished: the browser only uses a passkey on the site it was
  made for (`SITE_URL`'s host).
- Nothing worth stealing on the server: `auth_passkey` holds public keys.
  No hashes to crack, no password reuse, no credential stuffing.
- Magic links were ruled out as a way to sign in: they make an inbox as
  good as a password, and need outbound email we don't run.

How it works (`api/v2/src/auth/passkeys.ts`, on `@simplewebauthn/server`):

- **Sign-in** is usernameless: `POST /auth/passkey/options` returns a
  challenge, the browser offers this site's passkeys, and
  `POST /auth/passkey/sign-in` checks the signed answer. User
  verification is required. Failures all say the same thing, whether the
  passkey is unknown, its user is disabled, or the signature is bad.
- **Challenges** (`auth_passkey_challenge`) are random, single-use, expire
  after 5 minutes, and are tied to their purpose (and, for enrollment, to
  the user), so an answer can't be replayed or reused elsewhere.
- **Getting a passkey: enrollment links.** An admin makes a one-time link
  on the user's page (`POST /admin/users/{id}/enrollment`). It's valid for
  24 hours, works once, and a new link cancels the old one. Only its
  SHA-256 is stored (`auth_passkey_link`). The token is after the `#`
  (`/admin/enroll#<token>`), so it never reaches a server log or a
  Referer header. Opening it lets the person register a passkey and signs
  them in. The same link adds a passkey for another device; each person
  can have several.
- **Lost device:** an admin removes that passkey on the user's page, which
  also ends the user's sessions, and sends a new link. Nobody can remove
  their own last passkey.
- **Break-glass:** for the very first passkeys after deploy, or if every
  admin has lost theirs, print a link on the server (anyone who can run
  this already controls the server and database):

  ```sh
  # azure193, /opt/services/satellite-status
  docker compose exec api-v2 node dist/cli/enrollment-link.js <username>
  ```

- **Relying party:** the passkey's site is `SITE_URL`'s host name and the
  origin must be `SITE_URL` exactly. Its display name is
  "AMSAT - Satellite Status" (Matt, 2026-12-18); a passkey keeps the name
  it was made with, and many password managers show the host instead. Locally that's the dev server's
  `http://localhost:5173` (`frontend/v2/README.md`). Passkeys made for one
  host don't work on another, so production passkeys belong to
  `status.amsat.org`.

All sign-in tables start with `auth_` (Matt, 2026-12-18): `auth_session`,
`auth_passkey`, `auth_passkey_link`, `auth_passkey_challenge`.

## Sessions

- Sign-in creates a random 32-byte token. The browser gets it in a cookie;
  the database stores only its SHA-256 (`auth_session.token_hash`). A
  leaked database copy can't be replayed as a session.
- **Stored in MariaDB, not in memory**, so a redeploy doesn't sign anyone
  out and no signing secret has to be configured.
- Cookie `amsat_session`: `HttpOnly`, `Secure`, `SameSite=Strict`,
  `Path=/`. Over plain http (local development only) `Secure` is left off,
  following `SITE_URL`'s scheme.
- Sessions expire 12 hours after sign-in, or 2 hours after last use,
  whichever comes first. Sign-out deletes the row. Disabling a user,
  removing their admin rights, or removing one of their passkeys deletes
  their sessions too, so it takes effect at once.

## Admin endpoints and the feature flag

- Everything under `/api/v2/admin/` requires a signed-in user with
  `is_admin = 1` and `disabled_at IS NULL`, whose session started with a
  passkey (`auth_session.method`): 401 without a valid session, 403 for
  a signed-in non-admin or a WildApricot session (`wildapricot-auth.md`). These checks run in `onRequest` hooks,
  before the body is validated, so a signed-out caller learns nothing
  about what an endpoint accepts.
- Unknown body fields are rejected (400), not silently dropped, so a typo
  like `isAdmin` can't look like a successful change. This is set for all
  of api-v2 (`removeAdditional: false`).
- **No feature flag.** The sign-in and admin routes are always on. They
  were behind an `ADMIN_ENABLED` flag while the users migration was
  pending; it was removed (Matt, 2026-12-18) so no switch is left lying
  around. The PR that removed it merged only after
  `2026_12_13_2_users_for_v2_admin.sql` and `2026_12_18_passkeys.sql` had
  run in production.

## CSRF and guessing

- **CSRF:** `SameSite=Strict` keeps the cookie off cross-site requests. As
  a second layer, every state-changing request (`POST`, `PATCH`, `PUT`,
  `DELETE`) must carry an `Origin` header equal to `SITE_URL`; requests
  without one, or from another origin, get 403. Browsers always send
  `Origin` on these requests.
- **Sign-in and enrollment are rate-limited** per client address (10
  requests a minute on each of the four passkey and enrollment routes)
  and failures are logged. There's no password to guess; the limit keeps
  link tokens (32 random bytes) and the challenge table from being
  hammered.
- Client addresses come from `X-Forwarded-For`, which Traefik sets. The
  container is only reachable through Traefik, so the header can be
  trusted (`trustProxy`).

## Safeguards (#75)

An admin can't remove their own admin rights, disable themselves, or
remove their own last passkey, and the last enabled admin can't be
demoted or disabled. The API enforces this, not only the UI, so the admin
can't be locked out. If it happens anyway, the break-glass command above
gets someone back in.

## Not decided here

- (Decided 2026-12-18) WildApricot sign-in (#44) is a second way in for
  members, with the same sessions. It never opens the admin: admin
  endpoints need a passkey session. See `wildapricot-auth.md`.
- Sending enrollment links by email: for now the admin copies the link
  and sends it themselves. Email delivery can come later; it would only
  deliver links, never sign anyone in.
