const router = require('express').Router();
const Incident = require('../models/Incident');
const { asyncHandler } = require('../middleware/errors');

// Public status page: services with unresolved incidents
router.get('/', asyncHandler(async (req, res) => {
  const open = await Incident.find({ status: { $ne: 'resolved' } }).select('service severity title status firstAlertAt');
  const services = {};
  for (const i of open) {
    const s = (services[i.service] ||= { service: i.service, state: 'degraded', incidents: [] });
    if (i.severity === 'critical') s.state = 'outage';
    s.incidents.push({ title: i.title, severity: i.severity, status: i.status, since: i.firstAlertAt });
  }
  res.json({ operational: open.length === 0, services: Object.values(services) });
}));

module.exports = router;
