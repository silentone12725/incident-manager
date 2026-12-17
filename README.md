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
- No roles/permissions: any authenticated user can act on any incident
- Polling (10s) instead of websockets
- No rate limiting on auth or webhook endpoints
- Frontend has no automated tests

## Code0 usage experience
_Fill this in yourself with 3–5 real activities from your own use of Code0. For each: what you asked, how it helped, what you verified independently, and the outcome._

1. **Activity:** …
   - How Code0 helped: …
   - What I verified myself: …
   - Outcome: …
