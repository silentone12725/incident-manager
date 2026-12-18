require('dotenv').config();
const { positiveInteger, parseTrustProxy, parseRegistrationEnabled, parseOrigins } = require('./configParsers');

// Only a plain decimal number (digits, optional fractional part) is accepted.
// Anything else (typos like "15oops", signs, exponents, hex, empty, unset), zero,
// or a value below `min` falls back to the default.
function positiveNumber(value, fallback, min = 0) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!/^\d+(\.\d+)?$/.test(text)) return fallback;
  const n = Number(text);
  return Number.isFinite(n) && n > 0 && n >= min ? n : fallback;
}

if (process.env.NODE_ENV === 'production') {
  const defaults = ['dev-secret', 'dev-webhook-key', 'change-me', 'change-me-too'];
  for (const name of ['JWT_SECRET', 'WEBHOOK_API_KEY']) {
    const v = process.env[name];
    if (!v || defaults.includes(v)) throw new Error(`${name} must be set to a non-default value in production`);
  }
}

const isProduction = process.env.NODE_ENV === 'production';
const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
if (isProduction && trustProxy === 0) {
  console.warn('TRUST_PROXY is not set: rate limiting will treat all clients behind a proxy as one. Set it to the number of proxies in front of the server.');
}

module.exports = {
  port: process.env.PORT || 4000,
  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/incident-manager',
  jwtSecret: process.env.JWT_SECRET || 'dev-secret',
  webhookApiKey: process.env.WEBHOOK_API_KEY || 'dev-webhook-key',
  escalationMinutes: positiveNumber(process.env.ESCALATION_MINUTES, 15),
<<<<<<< HEAD
  escalationCheckSeconds: positiveNumber(process.env.ESCALATION_CHECK_SECONDS, 60),
  corsOrigins: parseOrigins(process.env.CORS_ORIGIN),
  registrationEnabled: parseRegistrationEnabled(process.env.REGISTRATION_ENABLED, !isProduction),
  trustProxy,
  rateLimitAuthMax: positiveInteger(process.env.RATE_LIMIT_AUTH_MAX, 20),
  rateLimitWebhookMax: positiveInteger(process.env.RATE_LIMIT_WEBHOOK_MAX, 300),
=======
  escalationCheckSeconds: positiveNumber(process.env.ESCALATION_CHECK_SECONDS, 60, 1), // drives setInterval: at least 1 s
>>>>>>> code0/strict-config-numbers
};
