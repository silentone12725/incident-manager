const mongoose = require('mongoose');

// One schedule for the whole app, addressed by its fixed key. The unique index on
// `key` is what stops two concurrent first PUTs from creating two schedules.
const scheduleSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'default', unique: true },
    members: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    rotationHours: { type: Number, required: true, min: 0.01 },
    startDate: { type: Date, required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Schedule', scheduleSchema);
