// Usage (from server/): npm run set-role -- <email> <admin|member>
// Updates an existing account's role. Registration only creates members, so this
// is how the first admin is made (register the account first, then run this).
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
  const user = await User.findOneAndUpdate({ email }, { role }, { returnDocument: 'after' });
  if (!user) throw new Error(`No user with email ${email}`);
  console.log(`${user.email} is now ${user.role}`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
