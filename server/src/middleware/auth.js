const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');
const mongoose = require('mongoose');
const User = require('../models/User');
const { HttpError, asyncHandler } = require('./errors');

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return next(new HttpError(401, 'Missing token'));
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    req.user = { id: payload.sub, name: payload.name };
    next();
  } catch {
    next(new HttpError(401, 'Invalid or expired token'));
  }
}

// Reads the role from the database on every call, so a promotion or demotion
// applies to tokens that are already issued. Use after requireAuth.
const requireAdmin = asyncHandler(async (req, res, next) => {
  const user = mongoose.isValidObjectId(req.user.id) ? await User.findById(req.user.id).select('role') : null;
  if (!user) throw new HttpError(401, 'Unknown user');
  if (user.role !== 'admin') throw new HttpError(403, 'Admin only');
  next();
});

function requireWebhookKey(req, res, next) {
  const key = req.headers['x-api-key'];
  const sha = (v) => crypto.createHash('sha256').update(v).digest();
  if (typeof key !== 'string' || !crypto.timingSafeEqual(sha(key), sha(config.webhookApiKey))) {
    return next(new HttpError(401, 'Invalid API key'));
  }
  next();
}

module.exports = { requireAuth, requireAdmin, requireWebhookKey };
