# Incident Manager

A small MERN incident and alert management app, inspired by on-call tooling for DevOps teams. It ingests Alertmanager-style webhooks, deduplicates alerts into incidents, and lets engineers acknowledge, annotate and resolve them.

## Features
- Alert webhook (`POST /api/webhook/alerts`, `x-api-key` protected) accepting Alertmanager/Grafana-style payloads
- Deduplication by fingerprint: repeated firing alerts fold into one open incident; a `resolved` alert auto-resolves it
- Incident lifecycle: triggered → acknowledged → resolved, with invalid transitions rejected (409)
- Timeline per incident, with manual notes
- Dashboard with filters, pagination, and MTTA/MTTR stats
- Public status page (services with open incidents)
- On-call rotation (`/api/oncall`): one rotating schedule; new incidents are assigned to whoever is on call
- JWT auth (register/login), input validation with Zod, central error handling

## Tech and architecture
- **MongoDB** + Mongoose, **Express**, **React** (Vite), **Node.js**
- `server/src`: `routes/` (HTTP) → `services/incidentService.js` (business logic) → `models/` (Mongoose); `middleware/` for auth and errors
- `client/src`: `api.js` (fetch wrapper), `components/` (Login, Dashboard, IncidentDetail, StatusPage)
- Vite dev server proxies `/api` to the backend

## Install and run
Requires Node 20+ and MongoDB (local or Docker).

```bash
# Option A: Docker
docker compose up --build        # UI on http://localhost:5173, API on :4000

# Option B: local
cd server && cp .env.example .env && npm install && npm run dev
cd client && npm install && npm run dev   # http://localhost:5173
```

The Compose secrets (`change-me`, `change-me-too`) are demo values; for any real use pass `JWT_SECRET` and `WEBHOOK_API_KEY` through the environment, and with `NODE_ENV=production` the server refuses to start on unset or default values.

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
Every user is a `member` or an `admin`. Registration only ever creates members, so nobody can make themselves an admin. The role is read from the database on every schedule update, so a promotion or demotion applies at once, even to a token that is already issued.

Admins are made by whoever runs the server, with database access. `set-role` only updates an existing account, it does not create one, so first register the account through the API, then run it from `server/`:

```bash
cd server && npm run set-role -- ada@example.com admin     # or: member
```

The email is matched ignoring case and surrounding spaces. An unknown email, an invalid role, missing arguments or a database error print the reason and exit non-zero.

Known limitation: `GET /api/oncall` returns the on-call member's name and email to every authenticated user, and registration is open.

These examples are illustrative (and assume Ada has been made an admin as above, otherwise the `PUT` returns 403): the test suite sends the same kinds of requests, but the commands below are not run automatically. Server on `localhost:4000`:

```bash
# Register a user, or log in if the account already exists; prints { token, user: { id, ... } }
signin() {
  local r
  r=$(curl -s -X POST localhost:4000/api/auth/register -H 'Content-Type: application/json' -d "{\"name\":\"$1\",\"email\":\"$2\",\"password\":\"password123\"}")
  echo "$r" | jq -e .token >/dev/null || r=$(curl -s -X POST localhost:4000/api/auth/login -H 'Content-Type: application/json' -d "{\"email\":\"$2\",\"password\":\"password123\"}")
  echo "$r"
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

# Send an alert and see the assignee
scripts/send-alert.sh firing payments critical
curl -s -H "Authorization: Bearer $TOKEN" localhost:4000/api/incidents | jq '.items[] | {title, assignedTo}'
```

## Testing
```bash
cd server && npm test
```
Uses Node's built-in test runner, Supertest and an in-memory MongoDB. Covers auth, webhook key/validation, dedup, auto-resolve, lifecycle transitions, error codes, stats and the status page.

## Screenshots
_TODO: add screenshots or a short demo link._

## Known limitations
- Polling (10s) instead of websockets
- Frontend has no automated tests
- No rate limiting on `/api/auth` and `/api/webhook`: passwords and the webhook key can be guessed without limit, and bcrypt makes floods of login or register requests costly. In a real deployment use `express-rate-limit` or a reverse proxy.
- Open self-registration: anyone who can reach the server can sign up, then acknowledge, resolve and annotate any incident and read member names and emails through `GET /api/oncall`; only the on-call schedule update needs the admin role. In a real deployment add an invite or allow-list, or a registration switch.
- CORS is open to every origin (a bare `cors()`): auth is a bearer header, not a cookie, so there is no CSRF path, but any website's scripts can call the public endpoints. In a real deployment restrict the allowed origin.
- No security headers (no `helmet`, no CSP in `nginx.conf`): small impact for a JSON API. In a real deployment add `helmet` and a CSP.
- The token is kept in `localStorage` for 8 hours with no revocation: an XSS bug would steal it, though no XSS sink exists in `client/src` today. In a real deployment use an httpOnly cookie with CSRF protection.
- Stale tokens: `requireAuth` does not load the user, so a deleted or demoted user keeps read, acknowledge and resolve access until the token expires (admin actions do re-check the database). In a real deployment load the user per request, or use short-lived tokens with refresh.
- Login timing: an unknown email skips bcrypt and answers faster, and `/api/auth/register` returns 409 for a taken email, so registered emails can be discovered. In a real deployment compare against a dummy hash on login.
- The public status page shows incident titles, severities and services to anyone; titles come from alert text and could expose internal detail. In a real deployment show only service and state, or require a token.

## Code0 usage experience
_Fill this in yourself with 3–5 real activities from your own use of Code0. For each: what you asked, how it helped, what you verified independently, and the outcome._

1. **Activity:** …
   - How Code0 helped: …
   - What I verified myself: …
   - Outcome: …
