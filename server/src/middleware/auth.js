const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');
const mongoose = require('mongoose');
const User = require('../models/User');
const { HttpError, asyncHandler } = require('./errors');

const SESSION_COOKIE = 'im_session';
const CSRF_HEADER = 'x-requested-with';
const CSRF_VALUE = 'incident-manager';
const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];

// Bearer header first, else the session cookie. Loads the user on every request,
// so deleted users, role changes and tokenVersion bumps take effect at once.
const requireAuth = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization || '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : null;
  const token = bearer || req.cookies?.[SESSION_COOKIE];
  if (!token) throw new HttpError(401, 'Missing token');

  // CSRF: cookie-authenticated unsafe requests need the custom header.
  if (!bearer && !SAFE_METHODS.includes(req.method) && req.headers[CSRF_HEADER] !== CSRF_VALUE) {
    throw new HttpError(403, 'Missing CSRF header');
  }

  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw new HttpError(401, 'Invalid or expired token');
  }
  const user = mongoose.isValidObjectId(payload.sub)
    ? await User.findById(payload.sub).select('name role tokenVersion')
    : null;
  // A token without tv counts as version 0.
  if (!user || (payload.tv ?? 0) !== (user.tokenVersion ?? 0)) throw new HttpError(401, 'Invalid or expired token');
  req.user = { id: user.id, name: user.name, role: user.role };
  next();
});

// Use after requireAuth, which already loaded the current role.
function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') return next(new HttpError(403, 'Admin only'));
  next();
}

function requireWebhookKey(req, res, next) {
  const key = req.headers['x-api-key'];
  const sha = (v) => crypto.createHash('sha256').update(v).digest();
  if (typeof key !== 'string' || !crypto.timingSafeEqual(sha(key), sha(config.webhookApiKey))) {
    return next(new HttpError(401, 'Invalid API key'));
  }
  next();
}

module.exports = { requireAuth, requireAdmin, requireWebhookKey, SESSION_COOKIE };
