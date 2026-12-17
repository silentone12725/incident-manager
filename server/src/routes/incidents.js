const router = require('express').Router();
const { z } = require('zod');
const Incident = require('../models/Incident');
const svc = require('../services/incidentService');
const { requireAuth } = require('../middleware/auth');
const { HttpError, asyncHandler } = require('../middleware/errors');

router.use(requireAuth);

const listSchema = z.object({
  status: z.enum(['triggered', 'acknowledged', 'resolved']).optional(),
  severity: z.enum(['critical', 'high', 'medium', 'low']).optional(),
  service: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
const noteSchema = z.object({ message: z.string().trim().min(1).max(1000) });

router.get('/stats', asyncHandler(async (req, res) => res.json(await svc.stats())));

router.get('/', asyncHandler(async (req, res) => {
  const { page, limit, ...filter } = listSchema.parse(req.query);
  const [items, total] = await Promise.all([
    Incident.find(filter).sort({ lastAlertAt: -1 }).skip((page - 1) * limit).limit(limit).select('-timeline'),
    Incident.countDocuments(filter),
  ]);
  res.json({ items, total, page, pages: Math.ceil(total / limit) });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const incident = await Incident.findById(req.params.id);
  if (!incident) throw new HttpError(404, 'Incident not found');
  res.json(incident);
}));

function transition(fn) {
  return asyncHandler(async (req, res) => {
    const result = await fn(req.params.id, req.user.name);
    if (!result) throw new HttpError(404, 'Incident not found');
    if (result.error) throw new HttpError(409, result.error);
    res.json(result.incident);
  });
}
router.post('/:id/ack', transition(svc.acknowledge));
router.post('/:id/resolve', transition(svc.resolve));

router.post('/:id/notes', asyncHandler(async (req, res) => {
  const { message } = noteSchema.parse(req.body);
  const incident = await Incident.findById(req.params.id);
  if (!incident) throw new HttpError(404, 'Incident not found');
  incident.timeline.push({ type: 'note', message, by: req.user.name });
  await incident.save();
  res.status(201).json(incident);
}));

module.exports = router;
