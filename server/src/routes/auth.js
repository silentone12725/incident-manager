const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const User = require('../models/User');
const config = require('../config');
const { HttpError, asyncHandler } = require('../middleware/errors');
const { requireAuth, SESSION_COOKIE } = require('../middleware/auth');
const { hashPassword, DUMMY_HASH } = require('../services/passwords');

const registerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
});
const loginSchema = z.object({ email: z.string().trim().email(), password: z.string().min(1) });

const sign = (user) => jwt.sign({ sub: user.id, tv: user.tokenVersion ?? 0 }, config.jwtSecret, { expiresIn: '8h' });
const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role });

// Same options to set and to clear, so the two can never differ. NODE_ENV is read
// at call time so Secure is on exactly in production.
const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'strict',
  secure: process.env.NODE_ENV === 'production',
  path: '/api',
});

async function checkCredentials(body) {
  const { email, password } = loginSchema.parse(body);
  const user = await User.findOne({ email: email.toLowerCase() });
  // Unknown email: still do a bcrypt compare so timing does not give it away.
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) throw new HttpError(401, 'Invalid email or password');
  return user;
}

router.post('/register', asyncHandler(async (req, res) => {
  if (!config.registrationEnabled) throw new HttpError(403, 'Registration is disabled');
  const { name, email, password } = registerSchema.parse(req.body);
  const passwordHash = await hashPassword(password);
  try {
    await User.create({ name, email, passwordHash });
  } catch (err) {
    if (err.code !== 11000) throw err; // a taken email looks the same as a new one
  }
  res.status(201).json({ message: 'Registration received. You can now sign in.' });
}));

router.post('/login', asyncHandler(async (req, res) => {
  const user = await checkCredentials(req.body);
  res.cookie(SESSION_COOKIE, sign(user), { ...cookieOptions(), maxAge: 8 * 60 * 60 * 1000 });
  res.json({ user: publicUser(user) });
}));

// For scripts and API clients that want a bearer token; sets no cookie.
router.post('/token', asyncHandler(async (req, res) => {
  const user = await checkCredentials(req.body);
  res.json({ token: sign(user), user: publicUser(user) });
}));

router.get('/me', requireAuth, asyncHandler(async (req, res) => {
  const user = await User.findById(req.user.id);
  res.json({ user: publicUser(user) });
}));

// Unauthenticated on purpose: it must clear the cookie even when the session is dead.
router.post('/logout', (req, res) => {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
  res.status(204).end();
});

module.exports = router;
