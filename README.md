# Incident Manager

A small MERN incident and alert management app, inspired by on-call tooling for DevOps teams. It ingests Alertmanager-style webhooks, deduplicates alerts into incidents, and lets engineers acknowledge, annotate and resolve them.

## Features
- Alert webhook (`POST /api/webhook/alerts`, `x-api-key` protected) accepting Alertmanager/Grafana-style payloads
- Deduplication by fingerprint: repeated firing alerts fold into one open incident; a `resolved` alert auto-resolves it
- Incident lifecycle: triggered → acknowledged → resolved, with invalid transitions rejected (409)
- Timeline per incident, with manual notes
- Dashboard with filters, pagination, and MTTA/MTTR stats
- Public status page (services with open incidents)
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

## Testing
```bash
cd server && npm test
```
Uses Node's built-in test runner, Supertest and an in-memory MongoDB. Covers auth, webhook key/validation, dedup, auto-resolve, lifecycle transitions, error codes, stats and the status page.

## Screenshots
_TODO: add screenshots or a short demo link._

## Known limitations
- No on-call rotation or escalation timers yet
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
