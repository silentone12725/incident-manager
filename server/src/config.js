require('dotenv').config();

// NaN, zero or negative values fall back to the default.
function positiveNumber(value, fallback) {
  const n = parseFloat(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

module.exports = {
  port: process.env.PORT || 4000,
  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/incident-manager',
  jwtSecret: process.env.JWT_SECRET || 'dev-secret',
  webhookApiKey: process.env.WEBHOOK_API_KEY || 'dev-webhook-key',
  escalationMinutes: positiveNumber(process.env.ESCALATION_MINUTES, 15),
  escalationCheckSeconds: positiveNumber(process.env.ESCALATION_CHECK_SECONDS, 60),
};
