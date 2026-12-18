---
type: Decision Record
title: WildApricot Member Sign-in
description: How AMSAT members sign in with WildApricot (launch.amsat.org) through api-v2, who may, what is stored, why it never opens the admin, the WildApricot app registration, and what is still to confirm.
tags: [api-v2, frontend-v2, auth, wildapricot, security, agents]
timestamp: 2026-12-18T00:00:00Z
---

# WildApricot Member Sign-in

Issue #44. Members sign in with WildApricot, AMSAT's membership system, so
comment-bearing reports (#1) can come from an accountable, signed-in
member. Decisions made by Matt on 2026-12-18. Sessions, cookies and CSRF
are shared with passkey sign-in and described in `admin-auth.md`.

## How it works

1. On `/account` (frontend-v2) the member clicks **Sign in with
   launch.amsat.org**. It's a plain link to
   `GET /api/v2/auth/wildapricot/start`. That's the domain members know
   for managing their membership (Matt), so the button names it.
2. api-v2 sets a random `state` in the `amsat_wa_state` cookie and
   redirects to `https://launch.amsat.org/sys/login/OAuthLogin` with the
   client ID, `scope=contacts_me` and the state.
3. The member signs in there with the email and password they use on
   launch.amsat.org. We never see either.
4. WildApricot redirects back to `/api/v2/auth/wildapricot/callback` with
   a one-time code. api-v2 checks the state against the cookie, swaps the
   code for a token at `https://oauth.wildapricot.org/auth/token` (client
   ID and secret in a Basic header), and reads
   `GET https://api.wildapricot.org/v2.2/accounts/{id}/contacts/me?includeDetails=true`.
   The token is then thrown away.
5. api-v2 creates or refreshes the member's `users` row, starts an
   ordinary session (`auth_session.method = 'wildapricot'`), and redirects
   to `/account`. Any failure also redirects to `/account`, with
   `?sign_in=failed|unavailable|not_member|disabled`, which the page
   explains.

Code: `api/v2/src/auth/wildapricot.ts` (WildApricot client and parsing),
`api/v2/src/routes/wildapricot.ts` (routes, user upsert),
`frontend/v2/app/routes/account.tsx`.

## Decisions (Matt, 2026-12-18)

1. **Who can sign in:** only current members. The status must be
   `Active` or `PendingRenewal` (compared ignoring case and punctuation).
   It's checked at every sign-in. Sessions already end within 12 hours,
   so there's no separate re-check.
2. **Never the admin.** Admin endpoints need a *passkey* session
   (`requireAdmin` checks `method = 'passkey'`, otherwise
   403 `passkey_required`), even for an admin who is also a member. Admin
   access never depends on WildApricot being up. frontend-v2's admin
   layout sends a WildApricot session to the passkey sign-in page.
3. **Matched by contact ID only.** `users.wildapricot_contact_id` is the
   key. There's no automatic merging with a passkey account by email or
   callsign. New rows get `username = 'wa-<contact id>'` and
   `password = '!'`, so they can't use v1's admin either.
4. **What we store:** contact ID, callsign, name (`display_name`) and
   AMSAT member number (`users.amsat_member_number`, for admin lookup).
   **No email**: `users.email` is NULL for members. Name, callsign and
   member number are re-read from WildApricot at every sign-in.
5. **Third-party apps** (Ionaut etc.) submitting on a member's behalf:
   deferred. Browser sign-in only for now.
6. **Sign-out** ends the status.amsat.org session only, not the
   WildApricot one.
7. **Order:** sign-in ships with the `/account` page first. Comments (#1)
   come after.

Already settled in #44: the callsign comes from the profile's **Call Sign**
field, normalized (trimmed, upper case, `normalizeCallsign`). If it's
missing or invalid, the member is stored with no callsign, and
`/account` tells them to fix their profile. They can't type a different
one. Plain status reports stay anonymous.

## Security notes

- **The state cookie is `SameSite=Lax`.** The return from launch.amsat.org
  is a cross-site navigation, and a `Strict` cookie wouldn't be sent with
  it. It's `HttpOnly`, scoped to `/api/v2/auth/wildapricot`, and lasts
  10 minutes. The state is 32 random bytes, compared in constant time.
  This stops login CSRF: someone else's code can't be forced onto your
  browser.
- **The session cookie is still `Strict`.** It's set on the callback's
  redirect, which is part of a cross-site chain, so the browser leaves it
  off that one navigation to `/account`. That doesn't matter: `/account`
  loads its data in the browser (`clientLoader`), and those same-site
  calls do carry it.
- **The client secret is api-v2's only.** frontend-v2 never sees it
  (`frontend-v2-stack.md`, "Security rules").
- Both routes are rate-limited (10 a minute per client address), like
  passkey sign-in.

## Configuration

All four are required: api-v2 won't start without them. The root
`docker-compose.yml` fills in placeholders for local development.

| Variable | GitHub | Value |
|---|---|---|
| `WILDAPRICOT_SITE_URL` | variable | `https://launch.amsat.org` |
| `WILDAPRICOT_ACCOUNT_ID` | variable | The Account # on WildApricot's Settings > Account page |
| `WILDAPRICOT_CLIENT_ID` | variable | The app's Client ID |
| `WILDAPRICOT_CLIENT_SECRET` | **secret** | The app's Client secret |

`cd.yml`'s configure-env writes them into the deploy `.env`. After a
deploy, it checks that `/account` answers and that `/start` redirects to
`WILDAPRICOT_SITE_URL`.

**WildApricot app registration** (a WildApricot admin, under Settings >
Integration > Authorized applications > Authorize application):
- Type **User authorization**. This is the type for member sign-in; a
  Server application is for API access.
- Name it "AMSAT - Satellite Status". Leave any API key on Read only. It
  isn't used, so don't copy it anywhere.
- Turn on **Authorize users via Wild Apricot single sign-on service**.
- Trusted redirect domain: `https://status.amsat.org`.

Tests never reach WildApricot. `buildApp` takes a `WildApricotClient`, and
the tests pass `FakeWildApricot` (`api/v2/test/helpers.ts`).

## What WildApricot actually returns (first real sign-in, 2026-12-18)

- **Admin API** `v2.2/accounts/{id}/contacts/me?includeDetails=true`,
  called with a member's own token, returns `Id`, `FirstName`,
  `LastName`, `DisplayName`, `Email`, `Status`, `MembershipLevel`,
  `IsAccountAdministrator`, and a few more. It has **no `FieldValues`**:
  `includeDetails` is ignored there. Status is read from `Status`.
- **`v2.2/accounts/{id}/contacts/{id}`** answers **403** to a member's
  own token.
- So custom fields (Call Sign, AMSAT Member Number) come from the
  **Public API**: `publicview/v1/accounts/{id}/contacts/me?includeDetails=true`,
  called with the same token. Its `includeDetails` adds `FieldValues`.
  The field must be visible to the member (Access "Edit in own profile"
  or "View only"), which Call Sign is.
- Each sign-in logs `wildapricot contact read`, with the property and
  field *names* it got (never values). Check it if a field goes missing.
