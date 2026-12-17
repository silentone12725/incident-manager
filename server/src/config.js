require('dotenv').config();

// Only a plain decimal number (digits, optional fractional part) is accepted.
// Anything else (typos like "15oops", signs, exponents, hex, empty, unset), zero,
// or a value below `min` falls back to the default.
function positiveNumber(value, fallback, min = 0) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!/^\d+(\.\d+)?$/.test(text)) return fallback;
  const n = Number(text);
  return Number.isFinite(n) && n > 0 && n >= min ? n : fallback;
}

module.exports = {
  port: process.env.PORT || 4000,
  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/incident-manager',
  jwtSecret: process.env.JWT_SECRET || 'dev-secret',
  webhookApiKey: process.env.WEBHOOK_API_KEY || 'dev-webhook-key',
  escalationMinutes: positiveNumber(process.env.ESCALATION_MINUTES, 15),
  escalationCheckSeconds: positiveNumber(process.env.ESCALATION_CHECK_SECONDS, 60, 1), // drives setInterval: at least 1 s
};
