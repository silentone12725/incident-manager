const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const config = require('./config');
const { makeLimiter } = require('./middleware/rateLimit');
const { errorHandler } = require('./middleware/errors');

const app = express();
app.set('trust proxy', config.trustProxy);
app.use(helmet());
// CORS is off unless origins are configured; bearer-token clients only (no credentials).
if (config.corsOrigins.length) app.use(cors({ origin: config.corsOrigins }));
app.use(express.json({ limit: '256kb' }));
app.use(cookieParser());

// One shared bucket per client IP for the credential endpoints; webhook has its own.
const authLimiter = makeLimiter({ windowMs: 15 * 60 * 1000, max: config.rateLimitAuthMax });
const webhookLimiter = makeLimiter({ windowMs: 60 * 1000, max: config.rateLimitWebhookMax });
for (const path of ['login', 'token', 'register']) app.post(`/api/auth/${path}`, authLimiter);
app.use('/api/webhook', webhookLimiter);

app.get('/api/health', (req, res) => res.json({ ok: true }));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/incidents', require('./routes/incidents'));
app.use('/api/oncall', require('./routes/oncall'));
app.use('/api/webhook', require('./routes/webhook'));
app.use('/api/status', require('./routes/status'));
app.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use(errorHandler);

module.exports = app;
