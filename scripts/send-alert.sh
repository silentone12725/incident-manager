#!/usr/bin/env bash
# Usage: scripts/send-alert.sh [firing|resolved] [service] [severity]
STATUS=${1:-firing}; SERVICE=${2:-payments}; SEVERITY=${3:-critical}
curl -s -X POST http://localhost:4000/api/webhook/alerts \
  -H "Content-Type: application/json" \
  -H "x-api-key: ${WEBHOOK_API_KEY:-dev-webhook-key}" \
  -d "{\"alerts\":[{\"status\":\"$STATUS\",\"labels\":{\"alertname\":\"HighCPU\",\"service\":\"$SERVICE\",\"severity\":\"$SEVERITY\"},\"annotations\":{\"summary\":\"CPU above 90% on $SERVICE\"}}]}"
echo
