const MIN_ROTATION_HOURS = 0.01;
const HOUR_MS = 3600000;

const isValidDate = (d) => d instanceof Date && !Number.isNaN(d.getTime());

/**
 * Who is on call at `now`? Pure: no database, no clock.
 *
 * The rotation starts at schedule.startDate with members[0]. Each member holds a
 * slot of rotationHours; after the last member it wraps to the first:
 *   index = floor((now - startDate) / (rotationHours * 3600000)) mod members.length
 *
 * Rules:
 * - Exactly at a handover instant the NEXT member is on call (floor, not ceil).
 * - now before startDate -> null. now exactly at startDate -> members[0].
 * - Missing schedule, empty or non-array members -> null.
 * - A one-person rotation always returns that person (once now >= startDate).
 * - now must be a Date; an invalid Date -> null.
 * - rotationHours must be a finite number >= 0.01, otherwise null (never a
 *   division by zero or a NaN index). Same for a startDate that is not a valid Date.
 * - If the selected entry is undefined or null (a hole in a sparse array, a null
 *   element) -> null.
 *
 * Guarantee: for any schedule object this returns the selected members entry
 * exactly as stored, or null; never undefined. It checks the shape of the
 * schedule but not the type of an entry: it is not a validator of user ids, the
 * PUT route is.
 */
function currentOnCall(schedule, now) {
  if (!schedule || !isValidDate(now)) return null;
  const { members, rotationHours, startDate } = schedule;
  if (!Array.isArray(members) || members.length === 0) return null;
  if (!isValidDate(startDate)) return null;
  if (typeof rotationHours !== 'number' || !Number.isFinite(rotationHours) || rotationHours < MIN_ROTATION_HOURS) return null;
  if (now < startDate) return null;

  // Whole milliseconds, so fractional hours like 0.1 still hit handovers exactly.
  const slotMs = Math.round(rotationHours * HOUR_MS);
  const index = Math.floor((now - startDate) / slotMs) % members.length;
  const entry = members[index];
  return entry == null ? null : entry;
}

module.exports = { currentOnCall };
