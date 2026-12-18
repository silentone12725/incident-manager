# Incident Manager

A small MERN incident and alert management app, inspired by on-call tooling for DevOps teams. It ingests Alertmanager-style webhooks, deduplicates alerts into incidents, and lets engineers acknowledge, annotate and resolve them.

## Features
- Alert webhook (`POST /api/webhook/alerts`, `x-api-key` protected) accepting Alertmanager/Grafana-style payloads
- Deduplication by fingerprint: repeated firing alerts fold into one open incident, even when identical alerts arrive at the same moment (a partial unique index plus atomic updates); a `resolved` alert auto-resolves it
- Incident lifecycle: triggered → acknowledged → resolved, with invalid transitions rejected (409)
- Timeline per incident, with manual notes
- Dashboard with filters, pagination, and MTTA/MTTR stats
- Public status page (service name and state only; no incident titles)
- On-call rotation (`/api/oncall`): one rotating schedule; new incidents are assigned to whoever is on call
- Auth: httpOnly cookie session for the UI, bearer tokens for scripts (`POST /api/auth/token`), rate limiting, security headers; input validation with Zod, central error handling

## Tech and architecture
- **MongoDB** + Mongoose, **Express**, **React** (Vite), **Node.js**
- `server/src`: `routes/` (HTTP) → `services/incidentService.js` (business logic) → `models/` (Mongoose); `middleware/` for auth and errors
- `client/src`: `api.js` (fetch wrapper), `components/` (Login, Dashboard, IncidentDetail, StatusPage)
- Vite dev server proxies `/api` to the backend

## Install and run
Requires Node 20.6+ (the tests use `--env-file`) and MongoDB (local or Docker).

```bash
# Option A: Docker
docker compose up --build        # UI on http://localhost:5173, API on :4000

# Option B: local (MongoDB must be running, e.g. docker run -d -p 27017:27017 mongo:7)
# Terminal 1, from the repository root: API on :4000
cd server && cp .env.example .env && npm install && npm run dev
# Terminal 2, from the repository root: UI on http://localhost:5173
cd client && npm install && npm run dev
```

### Configuration
Set in `server/.env` (see `.env.example`) or the environment:

| Variable | Meaning |
| --- | --- |
| `JWT_SECRET`, `WEBHOOK_API_KEY` | Secrets. With `NODE_ENV=production` the server refuses to start on unset or default values. |
| `REGISTRATION_ENABLED` | `true` or `false`. Unset or empty: open outside production, **closed in production**. Any other value stops the server starting. |
| `CORS_ORIGIN` | Comma separated origins allowed by CORS. Default: none (no CORS headers). For bearer-token clients only; the cookie session does not work cross-origin. |
| `TRUST_PROXY` | Number of proxies in front of the server (whole number). Default `0`: proxy headers are not trusted. `true` is rejected. |
| `RATE_LIMIT_AUTH_MAX` | Login, token and register requests per IP per 15 minutes, shared (default 20). |
| `RATE_LIMIT_WEBHOOK_MAX` | Webhook requests per IP per minute (default 300). |

### Docker modes
- `docker-compose.yml` is the **demo**: demo secrets (`change-me`, `change-me-too`), open registration, `TRUST_PROXY=1`.
- For production add the override: `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d`. It sets `NODE_ENV=production`, refuses to start unless `JWT_SECRET`, `WEBHOOK_API_KEY` and `TRUST_PROXY` are set, and leaves registration closed. Put a TLS-terminating proxy in front: the session cookie is `Secure` in production.
- `TRUST_PROXY` is `1` when clients reach the Compose nginx directly, `2` when a TLS proxy sits in front of it. If it is off in production the server logs a warning at startup, because rate limiting would then treat every client as one.
- With two proxies the outer one must set or overwrite `X-Forwarded-For` itself rather than pass a client-supplied value, and the Compose nginx and server (which publishes port 4000 in the base file) must not be reachable except through it. Otherwise a client can forge its address and evade the rate limit.

Send test alerts:

```bash
scripts/send-alert.sh firing payments critical
scripts/send-alert.sh firing payments critical   # deduplicated
scripts/send-alert.sh resolved payments critical
```

## On-call schedule
There is a single rotating schedule for the whole app. `GET /api/oncall` returns it together with whoever is on call right now; `PUT /api/oncall` replaces it. Both need a token, and `PUT` also needs the **admin** role (members get 403). A new incident gets `assignedTo` set to the member on call when it is created (it stays `null` if there is no schedule or nobody is on call yet); repeat alerts never change it.

The schedule is `members` (user ids, in rotation order, 1 to 100), `rotationHours` (0.01 to 8760) and `startDate` (an ISO 8601 datetime with `Z` or an offset, e.g. `2026-01-01T09:00:00Z`). The first member is on call from `startDate`; each member holds a slot of `rotationHours`, and exactly at a handover the next member takes over. Before `startDate` nobody is on call.

### Roles
Every user is a `member` or an `admin`. Registration only ever creates members, so nobody can make themselves an admin. The role is read from the database on every request, so a promotion or demotion applies at once, even to a token that is already issued.

Admins are made by whoever runs the server, with database access. To create the first admin without ever opening registration:

```bash
cd server
read -s ADMIN_PASSWORD; export ADMIN_PASSWORD      # at least 8 characters; never passed as an argument
npm run create-admin -- ada@example.com Ada Lovelace
unset ADMIN_PASSWORD
```

To change the role of an existing account, run `set-role` from `server/`:

```bash
cd server && npm run set-role -- ada@example.com admin     # or: member
```

The email is matched ignoring case and surrounding spaces. Both scripts print the reason and exit non-zero on an unknown or existing email, bad input or a database error. `set-role` signs the user out of every session when their role really changes (it bumps their `tokenVersion`); setting the role they already have changes nothing. Always use `set-role` to change roles: editing the `role` field directly in the database does not sign anyone out, so a directly promoted user's existing sessions become admin sessions at once, and a directly demoted user's old token still works for reading, acknowledging and resolving until it expires.

Known limitation: `GET /api/oncall` returns the on-call member's name and email to every authenticated user.

These examples are illustrative (and assume Ada has been made an admin as above, otherwise the `PUT` returns 403): the test suite sends the same kinds of requests, but the commands below are not run automatically. Server on `localhost:4000`:

```bash
# Register (ignored if the account exists), then get a bearer token; prints { token, user: { id, ... } }
signin() {
  curl -s -X POST localhost:4000/api/auth/register -H 'Content-Type: application/json' -d "{\"name\":\"$1\",\"email\":\"$2\",\"password\":\"password123\"}" >/dev/null
  curl -s -X POST localhost:4000/api/auth/token -H 'Content-Type: application/json' -d "{\"email\":\"$2\",\"password\":\"password123\"}"
}

# Sign in Ada (token and id) and Grace (id); safe to run repeatedly
ADA=$(signin Ada ada@example.com); TOKEN=$(echo "$ADA" | jq -r .token); ADA_ID=$(echo "$ADA" | jq -r .user.id)
GRACE_ID=$(signin Grace grace@example.com | jq -r .user.id)

# Set the schedule: two members, 12-hour rotation; the response is the stored schedule
curl -s -X PUT localhost:4000/api/oncall -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"members\":[\"$ADA_ID\",\"$GRACE_ID\"],\"rotationHours\":12,\"startDate\":\"2026-01-01T09:00:00Z\"}" | jq

# Read it and see who is on call now
curl -s -H "Authorization: Bearer $TOKEN" localhost:4000/api/oncall | jq

# A bad request returns 400
curl -s -i -X PUT localhost:4000/api/oncall -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"members":[],"rotationHours":0,"startDate":"nope"}'

# No token returns 401
curl -s -i localhost:4000/api/oncall

# Send an alert and see the assignee (only a NEW incident gets one; a repeat alert for an open incident keeps its assignee)
scripts/send-alert.sh firing payments critical
curl -s -H "Authorization: Bearer $TOKEN" localhost:4000/api/incidents | jq '.items[] | {title, assignedTo}'
```

## Testing
```bash
cd server && npm test
```
Uses Node's built-in test runner, Supertest and an in-memory MongoDB. Covers auth and sessions, rate limiting, CSRF, token invalidation, the admin scripts, webhook key/validation, dedup (including simultaneous duplicates), auto-resolve, lifecycle transitions, error codes, stats and the status page.

## Screenshots
Dashboard with escalation levels, an incident's timeline, and the public status page (demo data, escalation timers shortened for the capture):

![Dashboard](docs/screenshots/dashboard.png)
![Incident detail](docs/screenshots/incident-detail.png)
![Status page](docs/screenshots/status-page.png)

## Known limitations
- Polling (10s) instead of websockets
- Frontend has no automated tests
- Rate limits are per client IP, not per account, and need `TRUST_PROXY` set correctly behind a proxy. They live in each server process's memory: they reset on restart and are not shared between instances, so they assume a single instance (scaling out needs a shared store).
- A copied token stays valid until it expires (8 hours), except that deleting the user or changing their role with `set-role` invalidates all their tokens at once. Logout only clears the browser cookie, and there is no "sign out everywhere" action for ordinary users.
- Roles must be changed with `set-role`; editing the field in the database does not sign the user out (see Roles).
- CSRF protection rests on `SameSite=Strict` plus the `X-Requested-With` header. XSS could still act as the signed-in user while the page is open, though it cannot take the token away. Browser apps on another origin are not supported for the cookie session.
- Email enumeration is reduced, not closed: register responses are identical, but someone can register an address with a password of their choosing and then try to log in with it (a new address succeeds, an existing account answers 401), and small timing differences may remain. Closing this needs email verification or a restriction on who can register.
- Login timing: unknown emails are compared against a dummy hash at the current `BCRYPT_COST`. An account whose stored hash has a different cost (created before a future cost change, or imported) may still be told apart by timing until its password is rehashed; there is no rehash-on-login.
- No email verification, so open registration (the demo default) still lets anyone sign up; production defaults to closed.
- `GET /api/oncall` shows the on-call member's name and email to every signed-in user.

## Code0 usage experience
The base app (API, client, Compose, first 11 tests) was scaffolded before the Code0 tasks. All feature work below was done in Code0, one task per branch. Before approving each Code0 plan, I had it audited in several passes with two other assistants (Claude Code and ChatGPT), and revised the plan when they found gaps. After each task, Claude Code ran independent checks on the result. I never accepted a task on Code0's own report alone. One late correctness fix (a race that could create duplicate incidents for simultaneous identical alerts) was made with Claude Code rather than Code0, with its own test.

1. **Fixing the 401 bug**
   - Asked: the dashboard ignored its `onUnauthorized` prop, so an expired session left a broken page.
   - Code0 produced: `api.js` now throws errors carrying `status`, and the dashboard returns to the login form on a 401.
   - Verified myself: an app-signed token that expires after 2 seconds, then a garbage token. Both return to the login form. Validation (400) and server errors (500) do not log the user out, and a normal login still works.
   - Outcome: worked first time.

2. **Incident escalation, planned then built**
   - Asked: `escalateStale(now, thresholdMs)`, an escalation level and timeline entry, and a timer started only from `server.js`. The plan went through several revisions before I approved it (timing rule, level cap, config names).
   - Verified myself: ran the server with a 12-second threshold and watched an unacknowledged incident escalate, then escalate again.
   - Outcome: **Code0 was wrong first.** Its single bulk update used an aggregation pipeline without Mongoose's `updatePipeline` option, so the real run failed. It had not caught this itself. I reported it and it fixed it. It also added a `Co-authored-by` trailer to its commits, which I stripped before publishing.

3. **Escalation tests**
   - Asked: tests for just below, exactly at and after the threshold, repeat timing, cap at level 3, and that acknowledged and resolved incidents are excluded.
   - Code0 produced: 14 tests. The suite went from 11 to 25.
   - Verified myself: deliberately broke the logic and confirmed the tests failed.
   - Outcome: Code0 first cut the test branch from `master` without the escalation code. I reset the branch onto the feature branch and it redid the work.

4. **On-call schedule and incident assignment**
   - Asked: a rotating schedule, a pure `currentOnCall(schedule, now)`, an authenticated API, and assignment on new incidents.
   - Code0 produced: the model, service, routes, 37 tests and a startup index check. Claude Code raised edge cases in plan review (exact handover, fractional slots, the lookup failing) and Code0 added them.
   - Verified myself: ran every README curl example against a real server and database, then mutated the code and confirmed the tests failed.
   - Outcome: **Code0 was wrong twice.** Its mutation check hung forever: a test waited on a step that no longer ran and had no timeout, and its first fix targeted the wrong test. It also refused to commit because its own revert command failed on untracked files, so I committed it myself.

5. **Security review and hardening**
   - Asked: review the auth, webhook, config and error code and fix only what I chose.
   - Code0 produced: a report on default secrets, a non-timing-safe key comparison, an unpinned JWT algorithm and an exposed database port. Its review helper stopped because `npm audit` was refused, so Code0 finished the review itself. A later task added cookie sessions, CSRF protection, rate limiting, security headers and an admin-only schedule update. The suite is now 176 tests.
   - Verified myself: rebuilt Compose from scratch with nothing configured and drove the UI in a browser (login, acknowledge, expired session, Secure cookie over HTTPS). I also ran the production override.
   - Outcome: one suggested fix, making Compose refuse to start without secrets, would have broken the one-command start. I kept demo defaults and added a production override instead.
