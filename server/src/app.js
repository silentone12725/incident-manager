const express = require('express');
const cors = require('cors');
const { errorHandler } = require('./middleware/errors');

const app = express();
app.use(cors());
app.use(express.json({ limit: '256kb' }));

app.get('/api/health', (req, res) => res.json({ ok: true }));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/incidents', require('./routes/incidents'));
app.use('/api/oncall', require('./routes/oncall'));
app.use('/api/webhook', require('./routes/webhook'));
app.use('/api/status', require('./routes/status'));
app.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use(errorHandler);

module.exports = app;
