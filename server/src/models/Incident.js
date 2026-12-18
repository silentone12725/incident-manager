const mongoose = require('mongoose');

const timelineSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['triggered', 'alert', 'acknowledged', 'resolved', 'escalated', 'note'], required: true },
    message: { type: String, default: '' },
    by: { type: String, default: 'system' },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const incidentSchema = new mongoose.Schema(
  {
    fingerprint: { type: String, required: true, index: true },
    title: { type: String, required: true },
    service: { type: String, default: 'unknown', index: true },
    severity: { type: String, enum: ['critical', 'high', 'medium', 'low'], default: 'medium' },
    escalationLevel: { type: Number, default: 0 },
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    status: { type: String, enum: ['triggered', 'acknowledged', 'resolved'], default: 'triggered', index: true },
    alertCount: { type: Number, default: 1 },
    firstAlertAt: { type: Date, default: Date.now },
    lastAlertAt: { type: Date, default: Date.now },
    acknowledgedAt: Date,
    acknowledgedBy: String,
    resolvedAt: Date,
    lastEscalatedAt: Date,
    timeline: [timelineSchema],
  },
  { timestamps: true }
);

// At most one open incident per fingerprint. This is what makes deduplication safe when
// identical alerts arrive at the same moment: the loser of the race gets a duplicate-key
// error and folds into the winner instead of creating a second incident.
incidentSchema.index(
  { fingerprint: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ['triggered', 'acknowledged'] } }, name: 'one_open_per_fingerprint' }
);

module.exports = mongoose.model('Incident', incidentSchema);
