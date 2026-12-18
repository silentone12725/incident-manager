const rateLimit = require('express-rate-limit');

// In-memory store: counters are per process, reset on restart and are not shared
// between server instances.
function makeLimiter({ windowMs, max }) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: 'Too many requests' }),
  });
}

module.exports = { makeLimiter };
