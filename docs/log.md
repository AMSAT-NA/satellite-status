# Knowledge Bundle Update Log

## 2026-12-18 (v2 admin in production)
* **Update**: [agents/frontend-v2-stack](/agents/frontend-v2-stack.md): frontend-v2 is deployed by CD and shares
  `/admin` with v1's admin, one section at a time ("Sharing /admin with v1"); local `SITE_URL` for passkeys.

## 2026-12-18 (frontend-v2 scaffold)
* **Update**: [agents/admin-auth](/agents/admin-auth.md): sign-in is passkeys only (Matt, 2026-12-18): no
  passwords, no email sign-in. One-time enrollment links, several passkeys per person, a break-glass command
  on the server. The `ADMIN_ENABLED` flag is removed; sign-in and admin routes are always on (the PR merges
  after the users and passkeys migrations ran).
* **Update**: [agents/db-iterations](/agents/db-iterations.md): iteration 2b (passkey tables, and
  `user_session` becomes `auth_session`); sign-in tables share the `auth_` prefix; iteration 5 drops
  `users.password` instead of renaming it.
* **Update**: [agents/db-iterations](/agents/db-iterations.md): code that needs a migration merges after it
  has run in production, instead of hiding behind a flag.
* **Update**: [agents/frontend-v2-stack](/agents/frontend-v2-stack.md): security headers, how the API types
  are generated from `api/v2/openapi.json`, local development.
* **Update**: [agents/ci-pipeline](/agents/ci-pipeline.md): the `frontend-v2` job.

## 2026-12-18
* **Creation**: Added [agents/frontend-v2-stack](/agents/frontend-v2-stack.md): frontend-v2 is React with React
  Router 8 in framework mode (on Vite), one app for the admin and public pages; why not Next.js or a plain
  Vite app; security rules for the frontend server.
* **Creation**: Added [agents/admin-auth](/agents/admin-auth.md): api-v2 sign-in (ported bcrypt logins),
  database-backed sessions, the admin guard, CSRF and rate limiting, the `ADMIN_ENABLED` flag.
* **Creation**: Added [agents/db-iterations](/agents/db-iterations.md): v2's database work in iterations,
  starting with utf8mb4 and the users table, and the rules for production migrations.
* **Update**: [agents/api-v1-v2-dividing-line](/agents/api-v1-v2-dividing-line.md): section 4 points to the
  iterations; the catalog rule applies to the catalog split.

## 2026-11-07
* **Update**: [agents/changelog-convention](/agents/changelog-convention.md): CHANGELOG entries are
  dated by **merge date** (UTC), not the date they were written.
* **Creation**: Added [runbooks/2026-11-04-cutover](/runbooks/2026-11-04-cutover.md), the as-run record of
  the amsat.org/status to status.amsat.org cutover: timeline, deviations from the plan (the migration's
  1970-dated-row failure and recovery, the php.ini hotfix #51, #30's late corrections commits, the #49
  rebase), and lessons. The checklist used on the night is alongside it as a PDF.

## 2026-10-27
* **Update**: [agents/changelog-convention](/agents/changelog-convention.md) — entries now
  reference the **PR number** (required) instead of a commit SHA. Squash merges make the final
  SHA unknowable when the entry is written, and a branch SHA isn't on `main` afterwards. Also
  made "every PR gets an entry unless explicitly told otherwise" explicit, and documented how
  to handle two open PRs that both append to the CHANGELOG.

## 2026-08-01
* **Update**: [agents/ci-pipeline](/agents/ci-pipeline.md) — corrected the stale "CD is not yet
  implemented" note; CD has existed and deployed to production since. Points to `CD_NOTES.md` /
  `RESTRUCTURE_NOTES.md` at the repo root as the CD system of record.
* **Creation**: Added [agents/deploy-versioning](/agents/deploy-versioning.md) — design decisions
  for surfacing the deployed commit SHA and deploy timestamp on the frontend and API (Issue #20).
* **Creation**: Added [agents/changelog-convention](/agents/changelog-convention.md) — the
  convention agents must follow when updating the root `CHANGELOG`, and why it's a documented
  convention rather than a CI-enforced check.

## 2026-06-17
* **Initialization**: Created the `docs/` knowledge bundle and established the OKF bundle structure.
* **Creation**: Added [agents/ci-pipeline](/agents/ci-pipeline.md) — CI pipeline design decisions following migration from GitLab to GitHub Actions.
