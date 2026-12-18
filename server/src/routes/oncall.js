const router = require('express').Router();
const { z } = require('zod');
const Schedule = require('../models/Schedule');
const User = require('../models/User');
const { currentOnCall } = require('../services/oncall');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { HttpError, asyncHandler } = require('../middleware/errors');

router.use(requireAuth);

const scheduleSchema = z.object({
  members: z.array(z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid user id')).min(1).max(100),
  rotationHours: z.number().min(0.01).max(8760),
  startDate: z.iso.datetime({ offset: true }),
});

// The app has a single schedule, always addressed by its fixed key.
const findSchedule = () => Schedule.findOne({ key: 'default' });

router.get('/', asyncHandler(async (req, res) => {
  const schedule = await findSchedule();
  const id = currentOnCall(schedule, new Date());
  const user = id ? await User.findById(id).select('name email') : null;
  res.json({ schedule, onCall: user ? { id: user.id, name: user.name, email: user.email } : null });
}));

router.put('/', requireAdmin, asyncHandler(async (req, res) => {
  const { members, rotationHours, startDate } = scheduleSchema.parse(req.body);

  const distinct = [...new Set(members)];
  if ((await User.countDocuments({ _id: { $in: distinct } })) !== distinct.length) {
    throw new HttpError(400, 'Every member must be an existing user');
  }

  const replace = () =>
    Schedule.findOneAndUpdate(
      { key: 'default' },
      { members, rotationHours, startDate: new Date(startDate) },
      { upsert: true, returnDocument: 'after', runValidators: true }
    );

  let schedule;
  try {
    schedule = await replace();
  } catch (err) {
    // Two first-time PUTs raced: the unique key rejected the loser. The document
    // exists now, so one retry is a plain update that applies this caller's values.
    if (err.code !== 11000) throw err;
    schedule = await replace();
  }
  res.json(schedule);
}));

module.exports = router;
