const jwt = require('jsonwebtoken');
const config = require('../config');
const { HttpError } = require('./errors');

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return next(new HttpError(401, 'Missing token'));
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    req.user = { id: payload.sub, name: payload.name };
    next();
  } catch {
    next(new HttpError(401, 'Invalid or expired token'));
  }
}

function requireWebhookKey(req, res, next) {
  if (req.headers['x-api-key'] !== config.webhookApiKey) return next(new HttpError(401, 'Invalid API key'));
  next();
}

module.exports = { requireAuth, requireWebhookKey };
