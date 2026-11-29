# surfcast — Security rules

Claude Code: read this file before every change. Every feature must follow
these rules. If a request would break one, stop and tell me instead of
doing it.

Our stack: React + Vite on Vercel · Supabase (Postgres, Storage) · Python
jobs on GitHub Actions (public repo) · Open-Meteo, Windy, Meteocat, Puertos
del Estado as data sources · anonymous ratings (no user accounts).

---

## 1. Secrets

- Only two keys may ever reach the browser: `VITE_SUPABASE_URL` and
  `VITE_SUPABASE_ANON_KEY` (public by design; RLS protects the data).
- Everything else lives only in GitHub Actions secrets or Vercel
  environment variables: `SUPABASE_SERVICE_ROLE_KEY`, `WINDY_API_KEY`,
  `METEOCAT_API_KEY`, Copernicus credentials, admin credentials.
- Never put a secret in code, in a commit, in a log line, in an error
  message or in a URL. `.env` is in `.gitignore`; only `.env.example`
  (with empty values) is committed.
- The repo is public: assume anyone can read every file and every past
  commit. If a secret ever lands in git, rotate it immediately; deleting
  the commit is not enough.
- Rotate keys every 90 days and whenever someone else had access.

## 2. Database (Supabase)

- Row Level Security is ON for every table, with no exceptions, including new
  ones. A migration that creates a table must also enable RLS and add
  policies in the same file.
- Default deny. Public (anon) role may only:
  - `SELECT` on public tables: spots, forecasts, predictions, aggregated
    community view.
  - `INSERT` on ratings, and only through a database function that
    validates the input and enforces rate limits.
  - Never `UPDATE` or `DELETE` anything.
- Individual ratings are never readable by the public; only the
  aggregated view (median, min. 3 reports).
- Views use `security_invoker = true` so they respect RLS.
- Storage buckets: snapshots are public read, write only by the service
  role. No public uploads.
- Only the GitHub Actions jobs use the service role key.
- Disable every Supabase Auth provider we don't use.
- After any database change, try to break it: run queries with the anon
  key that should fail (read raw ratings, update a forecast, delete a
  spot) and confirm they do.

## 3. Input validation (trust nothing)

Validate on the frontend for UX, and again on the backend (database
function / constraints) for security. The backend check is the real one.

- Ratings: enums only (wave size, surface, crowd), score 1–5, time within
  today/yesterday, comment ≤ 280 chars, stripped of HTML. Use DB `CHECK`
  constraints too.
- Treat as untrusted, and validate type, range and size before storing or
  using:
  - API responses (Open-Meteo, Windy, Meteocat, PORTUS, Copernicus)
  - Downloaded images: check content type and max size, re-encode before
    storing
  - URL parameters, headers, localStorage, environment variables
  - Anything returned by a dependency
- Never build SQL by string concatenation; use the Supabase client or
  parameterised queries.
- Never render user text as HTML (no `dangerouslySetInnerHTML`).

## 4. Abuse and rate limiting

- Ratings: max 3 per device per day **and** max ~20 per IP per hour,
  enforced server-side (database function or Supabase Edge Function).
- Invisible CAPTCHA (Cloudflare Turnstile) on the rating form and any
  other public form. Verify the token server-side.
- The removal-request form and any future contact form get the same
  protection.
- Location "near beach" is checked on the device and can be faked: it
  only lowers or raises a rating's weight, it never grants access to
  anything.

## 5. Admin

- No admin page protected by a single shared password in an env var.
  Use Supabase Auth with my account only (email + magic link or
  passkey), plus an RLS check on an `admins` table.
- Admin actions (hide rating, remove spot) are logged with time and
  admin id.

## 6. Web app (Vercel)

- HTTPS only (Vercel default) with HSTS.
- Security headers in `vercel.json`:
  - `Content-Security-Policy` allowing only our own origin, the Supabase
    URL, the map tile server and Turnstile
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy`: only geolocation (asked on demand), nothing else
  - `frame-ancestors 'none'`
- No third-party scripts except those listed in the CSP. Every new one
  needs a reason.

## 7. GitHub and CI (public repo)

- Turned on in repo settings: secret scanning + push protection,
  Dependabot alerts + security updates, CodeQL code scanning.
- Workflows:
  - `permissions:` set to the minimum (default `contents: read`).
  - Third-party actions pinned to a full commit SHA, not a tag.
  - Secrets never used in workflows triggered by `pull_request` from
    forks.
  - Never `echo` secrets; mask any derived values.
- Branch protection on `main`: changes go through a PR where the checks
  (tests, lint, CodeQL, dependency audit, secret scan) must pass.

## 8. Dependencies (supply chain)

- Add a dependency only when it clearly saves work; prefer the standard
  library and what we already use. Fewer packages = smaller attack
  surface.
- Commit lockfiles (`package-lock.json`, pinned `requirements.txt`).
- CI runs `npm audit --audit-level=high` and `pip-audit`; high/critical
  issues block the merge.
- Dependabot updates weekly; security patches applied the same day.
- Check transitive dependencies too (audit tools cover them; review what
  a new package pulls in before adding it).
- Before adding a package: check maintainers, downloads, last release,
  and that the name is spelled right (typosquatting).

## 9. Privacy (collect only what we need)

- Store: rating answers, time, spot, random device id, near-beach yes/no,
  a copy of the forecast shown.
- Never store: IP addresses (beyond short-lived rate-limit counters),
  GPS coordinates, names, emails of normal users, or fingerprints.
- Analytics: cookie-free and aggregated only.
- Keep the privacy page accurate whenever data collection changes.
- Delete raw data we no longer need (old snapshots, old raw forecasts).

## 10. Keep it simple

- Write only what the feature needs. Less code, fewer endpoints and fewer
  services mean fewer holes.
- Remove dead code, unused tables, unused env vars and unused packages.

## 11. Every change (checklist)

Before saying a task is done, Claude Code confirms:

1. No new secret is exposed; nothing sensitive is logged.
2. New tables have RLS + policies; anon access was tested to fail where it
   should.
3. All new inputs are validated on the backend.
4. New dependencies were justified and audited.
5. Security headers and CSP still work (nothing new blocked or opened).
6. Privacy page still matches what we collect.
7. Tests and security checks in CI pass.
