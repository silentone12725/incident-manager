const crypto = require('crypto');
const Incident = require('../models/Incident');
const Schedule = require('../models/Schedule');
const { currentOnCall } = require('./oncall');

const SEVERITIES = ['critical', 'high', 'medium', 'low'];

function fingerprintFor(alert) {
  if (alert.fingerprint) return String(alert.fingerprint);
  const l = alert.labels || {};
  return crypto.createHash('sha1').update(`${l.alertname || ''}|${l.service || l.job || ''}`).digest('hex');
}

function normalizeSeverity(s) {
  const v = String(s || '').toLowerCase();
  if (v === 'warning') return 'medium';
  if (v === 'info') return 'low';
  return SEVERITIES.includes(v) ? v : 'medium';
}

// Fold a repeat alert into the open incident with this fingerprint, atomically, so
// concurrent duplicates never lose a count or a timeline entry. Null if none is open.
function foldIntoOpen(fingerprint) {
  const now = new Date();
  return Incident.findOneAndUpdate(
    { fingerprint, status: { $ne: 'resolved' } },
    {
      $inc: { alertCount: 1 },
      $set: { lastAlertAt: now },
      $push: { timeline: { type: 'alert', message: 'Duplicate alert received', at: now } },
    },
    { returnDocument: 'after' }
  );
}

/**
 * Process one Alertmanager-style alert.
 * firing   -> create an incident, or fold into the open incident with the same fingerprint (dedup)
 * resolved -> resolve the open incident with that fingerprint
 */
async function processAlert(alert) {
  const fingerprint = fingerprintFor(alert);
  const open = await Incident.findOne({ fingerprint, status: { $ne: 'resolved' } });

  if (alert.status === 'resolved') {
    if (!open) return { action: 'ignored' };
    open.status = 'resolved';
    open.resolvedAt = new Date();
    open.timeline.push({ type: 'resolved', message: 'Alert resolved by source' });
    await open.save();
    return { action: 'resolved', incident: open };
  }

  const folded = await foldIntoOpen(fingerprint);
  if (folded) return { action: 'deduplicated', incident: folded };

  // Assign the current on-call member. A failed lookup must never block incident creation.
  let assignedTo = null;
  try {
    const schedule = await Schedule.findOne({ key: 'default' });
    assignedTo = currentOnCall(schedule, new Date());
  } catch (err) {
    console.error('On-call lookup failed', err);
  }

  const labels = alert.labels || {};
  let incident;
  try {
    incident = await Incident.create({
      assignedTo,
      fingerprint,
      title: (alert.annotations && alert.annotations.summary) || labels.alertname || 'Unnamed alert',
      service: labels.service || labels.job || 'unknown',
      severity: normalizeSeverity(labels.severity),
      firstAlertAt: alert.startsAt ? new Date(alert.startsAt) : new Date(),
      timeline: [{ type: 'triggered', message: 'Incident created from alert' }],
    });
  } catch (err) {
    // Another alert with the same fingerprint created the incident first (unique index):
    // this one is a duplicate. Anything else is a real failure.
    if (err.code !== 11000) throw err;
    const winner = await foldIntoOpen(fingerprint);
    if (!winner) throw err;
    return { action: 'deduplicated', incident: winner };
  }
  return { action: 'created', incident };
}

async function acknowledge(id, userName) {
  const incident = await Incident.findById(id);
  if (!incident) return null;
  if (incident.status !== 'triggered') return { error: `Cannot acknowledge a ${incident.status} incident` };
  incident.status = 'acknowledged';
  incident.acknowledgedAt = new Date();
  incident.acknowledgedBy = userName;
  incident.timeline.push({ type: 'acknowledged', by: userName });
  await incident.save();
  return { incident };
}

async function resolve(id, userName) {
  const incident = await Incident.findById(id);
  if (!incident) return null;
  if (incident.status === 'resolved') return { error: 'Incident is already resolved' };
  incident.status = 'resolved';
  incident.resolvedAt = new Date();
  incident.timeline.push({ type: 'resolved', by: userName, message: 'Resolved manually' });
  await incident.save();
  return { incident };
}

async function stats() {
  const [row] = await Incident.aggregate([
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        open: { $sum: { $cond: [{ $ne: ['$status', 'resolved'] }, 1, 0] } },
        mttaMs: { $avg: { $cond: ['$acknowledgedAt', { $subtract: ['$acknowledgedAt', '$firstAlertAt'] }, null] } },
        mttrMs: { $avg: { $cond: ['$resolvedAt', { $subtract: ['$resolvedAt', '$firstAlertAt'] }, null] } },
      },
    },
  ]);
  const bySeverity = await Incident.aggregate([
    { $match: { status: { $ne: 'resolved' } } },
    { $group: { _id: '$severity', count: { $sum: 1 } } },
  ]);
  return {
    total: row ? row.total : 0,
    open: row ? row.open : 0,
    mttaSeconds: row && row.mttaMs != null ? Math.round(row.mttaMs / 1000) : null,
    mttrSeconds: row && row.mttrMs != null ? Math.round(row.mttrMs / 1000) : null,
    openBySeverity: Object.fromEntries(bySeverity.map((b) => [b._id, b.count])),
  };
}

module.exports = { processAlert, acknowledge, resolve, stats, fingerprintFor, normalizeSeverity };
