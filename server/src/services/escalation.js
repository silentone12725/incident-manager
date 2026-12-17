const Incident = require('../models/Incident');

const MAX_ESCALATION_LEVEL = 3;

// Escalates triggered incidents whose last escalation (or first alert, if never
// escalated) is at least thresholdMs old. Each incident is updated atomically
// in the database, so overlapping runs cannot escalate it twice.
async function escalateStale(now, thresholdMs) {
  const nowDate = new Date(now);
  const cutoff = new Date(nowDate.getTime() - thresholdMs);

  const result = await Incident.updateMany(
    {
      status: 'triggered',
      $and: [
        {
          $or: [
            { lastEscalatedAt: { $lte: cutoff } },
            { lastEscalatedAt: null, firstAlertAt: { $lte: cutoff } },
          ],
        },
        { escalationLevel: { $not: { $gte: MAX_ESCALATION_LEVEL } } },
      ],
    },
    [
      {
        $set: {
          escalationLevel: { $add: [{ $ifNull: ['$escalationLevel', 0] }, 1] },
          lastEscalatedAt: nowDate,
        },
      },
      {
        // Pipeline updates skip Mongoose defaults, so `by` is set explicitly.
        // This stage runs after the increment, so the level is already the new one.
        $set: {
          timeline: {
            $concatArrays: [
              { $ifNull: ['$timeline', []] },
              [
                {
                  type: 'escalated',
                  message: { $concat: ['Escalated to level ', { $toString: '$escalationLevel' }] },
                  by: 'system',
                  at: nowDate,
                },
              ],
            ],
          },
        },
      },
    ],
    { updatePipeline: true }
  );

  return result.modifiedCount;
}

module.exports = { escalateStale, MAX_ESCALATION_LEVEL };
