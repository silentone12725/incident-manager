const router = require('express').Router();
const { z } = require('zod');
const { requireWebhookKey } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errors');
const { processAlert } = require('../services/incidentService');

// Alertmanager-compatible payload
const payloadSchema = z.object({
  alerts: z.array(
    z.object({
      status: z.enum(['firing', 'resolved']).default('firing'),
      labels: z.record(z.string(), z.string()).default({}),
      annotations: z.record(z.string(), z.string()).default({}),
      fingerprint: z.string().optional(),
      startsAt: z.string().optional(),
    })
  ).min(1).max(100),
});

router.post('/alerts', requireWebhookKey, asyncHandler(async (req, res) => {
  const { alerts } = payloadSchema.parse(req.body);
  const results = [];
  for (const alert of alerts) {
    const r = await processAlert(alert);
    results.push({ action: r.action, incidentId: r.incident ? r.incident.id : null });
  }
  res.status(202).json({ results });
}));

module.exports = router;
