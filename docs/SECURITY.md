# SIGNAL security

SIGNAL has two layers of access control:

1. **Outer layer: Vercel Authentication** (team login) protects every Vercel deployment. It stays on.
2. **Inner layer: SIGNAL login and roles** (this document), enforced by the server on every route.

the historical bank-derived records must not be put on any publicly accessible service without the bank's written
authorisation. Outputs contain pseudonyms only (`C-00001`…); no personal fields exist anywhere.

## Accounts and passwords

- An account has a username, display name, role, active flag and a password hash: Node `crypto.scrypt`,
  16-byte random salt, N = 2^15, r = 8, p = 1, 64-byte key. Passwords have at least 12 characters.
- **Postgres (`DATABASE_URL` set; the production default on Render):** accounts live in the `users` table,
  together with decisions, the audit trail and settings. TLS is required in production (`sslmode=require`).
- **Local / Docker without `DATABASE_URL`:** accounts live in SQLite at `$SIGNAL_DATA_DIR/signal.db` (default
  `data/signal.db`, gitignored), together with decisions and the audit trail.
- **Serverless (Vercel):** accounts come from the `SIGNAL_USERS` environment variable, a JSON array of
  `{username, display_name, role, salt, hash}`. It never holds a plaintext password (the server refuses
  one). Users from `SIGNAL_USERS` are read-only in the app.
- No account exists in code. Nothing in the repository holds a password, hash or session secret; a test
  (`src/test/api.test.ts`, "no credentials in tracked files") fails if one appears.

### Managing users

```sh
npm run user:add -- --username jane.rm --role rm --name "Jane M."            # hidden password prompt (12+ chars)
npm run user:add -- --username sam.sup --role supervisor --generate          # generated, printed once
npm run user:list
npm run user:demo                                                            # rm.demo, supervisor.demo, viewer.demo
npm run user:export-env                                                      # SIGNAL_USERS JSON (hashes only)
```

Administrators (role `admin`) can also create, deactivate, reactivate and reset users in the app.
A generated password is shown once to the administrator and never stored in plaintext.

### Setting up Vercel (instructions only; done by the project owner)

1. Create the users locally (`npm run user:add …`), then run `npm run user:export-env` and copy the one line
   of JSON it prints.
2. In the Vercel dashboard: Project → Settings → Environment Variables, add
   - `SIGNAL_USERS` = that JSON (mark it Sensitive),
   - `SIGNAL_SESSION_SECRET` = a random value of at least 32 bytes, for example the output of
     `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` (mark it Sensitive).
3. Redeploy. Without `SIGNAL_SESSION_SECRET` a production deployment answers every request with
   503 "SIGNAL is not configured" rather than run with a weak secret.

On Vercel there is no SQLite. Without `DATABASE_URL`, decisions and the audit trail are kept in memory (the UI
shows "Demo mode: decisions are not saved"); logins still work from `SIGNAL_USERS`. With `DATABASE_URL` (the
Render Postgres external URL, docs/DEPLOY.md (f)) decisions and the audit trail are saved in Postgres.

## Roles (server-side, every route)

| Role | Can |
|---|---|
| viewer | Read all three tabs. No decisions. |
| rm (relationship manager) | Read; record decisions on Help, Service first, Investigate and Wait; only **propose** a Sell. |
| supervisor | Everything an rm can, plus approve or reject Sell proposals made by **someone else** (four-eyes), plus the audit log. |
| admin | User management only. No customer data, no decisions. |

The check runs in `src/server/routes.ts` before any handler; the UI only mirrors it and explains disabled
actions ("Supervisor approval required"). The full route × role matrix is tested.

## Sessions

- `signal_session` cookie: HttpOnly, SameSite=Strict, Secure over HTTPS, signed with HMAC-SHA256 using
  `SIGNAL_SESSION_SECRET`. It holds only a session id, user id, issue time, last-seen time and CSRF token.
- 8-hour absolute expiry and 30-minute idle expiry (activity refreshes the idle timer).
- Logout revokes the session id on the server (revocation list) and clears both cookies. Deactivating a
  user ends their sessions at the next request.
- Production refuses to serve if the secret is missing or shorter than 32 bytes. `npm run demo` writes a
  random one to `.env.local` (gitignored). In development without a secret, a random per-process secret is used.
- CSRF: double submit. Every POST must send `X-CSRF-Token` equal to the readable `signal_csrf` cookie, which
  must also equal the token inside the signed session.

## Brute-force protection

- At most 5 login attempts per minute per (username, IP) → 429.
- 10 consecutive failures lock the account for 15 minutes (correct passwords are refused while locked).
- One generic message for an unknown username, a wrong password and a locked account; unknown usernames
  still pay the scrypt cost, so timing does not reveal which usernames exist.

## Audit trail

An append-only table (`audit_events`): SQLite triggers abort any UPDATE or DELETE, Postgres triggers reject any
UPDATE, DELETE or TRUNCATE (for a bank deployment also grant the app role only SELECT/INSERT on it), the store
has no update or delete method, and no route changes it. Each event has a timestamp, user, role, an IP hash (SHA-256 with a
server salt derived from the session secret; the raw IP is never stored), the event type, the customer
pseudonym if any, and details.

Events: `login_success`, `login_failure`, `login_rate_limited`, `lockout`, `logout`, `decision_created`,
`sell_proposal`, `sell_approved`, `sell_rejected`, `user_created`, `user_deactivated`, `user_reactivated`,
`user_password_reset`.

Supervisors see the Audit log screen (filters by event and user) and can export it as CSV; CSV cells that
start with `=`, `+`, `-`, `@`, tab or carriage return are prefixed with `'` (formula-injection protection).

## Secrets hygiene

- Never commit `data/`, `*.db`, `.env*`, `*.parquet` or `.venv` (all gitignored; checked before every commit).
- Demo passwords are printed once, in the terminal that created them. Change them after a demo:
  `npm run user:add` new accounts and deactivate the demo ones in the Users screen (admin), or delete
  `data/signal.db` to start again.

## Open demo (presentation only)

`SIGNAL_DEMO_OPEN=true` adds an "Enter demo (no password)" button to the sign-in page. It issues a normal
session for the demo Marketing Head account (the four demo accounts are created on first use with random
passwords nobody sees), and the "View as" switch moves between the demo roles. Role rules and portfolios still
apply, so the IT Administrator never sees a customer.

- While it is on, the demo accounts cannot create or reset users or upload datasets (403). They can edit settings (thresholds, tariffs, exchange rates) so the IT screens can be shown.
- It is rate-limited and every entry and switch is written to the audit log (`demo_enter`, `demo_role_switch`).
- Anyone who has the address can use it, and it reaches whatever datasets are loaded on that server, including the
  the historical bank extract. The project owner approved this for the presentation. Switch it off straight afterwards by
  setting `SIGNAL_DEMO_OPEN` back to `false` and redeploying.

