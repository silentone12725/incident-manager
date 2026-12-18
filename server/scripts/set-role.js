// Usage (from server/): npm run set-role -- <email> <admin|member>
// Updates an existing account's role and signs the user out of every session.
// This is the supported way to change a role; do not edit the field in the database.
const mongoose = require('mongoose');
const config = require('../src/config');
const User = require('../src/models/User');

const ROLES = ['admin', 'member'];

async function main() {
  const [rawEmail, role] = process.argv.slice(2);
  if (!rawEmail || !rawEmail.trim()) throw new Error('Usage: set-role <email> <admin|member>');
  if (!ROLES.includes(role)) throw new Error(`Role must be one of: ${ROLES.join(', ')}`);
  const email = rawEmail.trim().toLowerCase();

  await mongoose.connect(config.mongoUri);
  // Only match a user whose effective role differs (a missing role counts as member),
  // and bump tokenVersion in the same update so their existing sessions end.
  const filter = role === 'admin' ? { email, role: { $ne: 'admin' } } : { email, role: 'admin' };
  const user = await User.findOneAndUpdate(filter, { role, $inc: { tokenVersion: 1 } }, { returnDocument: 'after' });
  if (user) {
    console.log(`${user.email} is now ${user.role}; their existing sessions were signed out`);
    return;
  }
  const existing = await User.findOne({ email }).select('email');
  if (!existing) throw new Error(`No user with email ${email}`);
  console.log(`${existing.email} is already ${role}; nothing changed`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
