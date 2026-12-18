// Usage (from server/): ADMIN_PASSWORD=... npm run create-admin -- <email> <name>
// Creates an admin account directly in the database, so production never needs
// open registration. The password comes from the environment, not an argument.
const mongoose = require('mongoose');
const { z } = require('zod');
const config = require('../src/config');
const User = require('../src/models/User');
const { hashPassword } = require('../src/services/passwords');

async function main() {
  const [rawEmail, ...nameParts] = process.argv.slice(2);
  const password = process.env.ADMIN_PASSWORD;
  if (!rawEmail || !nameParts.join(' ').trim()) throw new Error('Usage: ADMIN_PASSWORD=... create-admin <email> <name>');
  if (!password) throw new Error('Set ADMIN_PASSWORD in the environment');
  const parsed = z
    .object({
      email: z.string().trim().email(),
      name: z.string().trim().min(1).max(80),
      password: z.string().min(8).max(128),
    })
    .safeParse({ email: rawEmail, name: nameParts.join(' '), password });
  if (!parsed.success) throw new Error(`Invalid input: ${parsed.error.issues.map((i) => `${i.path[0]} ${i.message}`).join('; ')}`);
  const email = parsed.data.email.toLowerCase();

  await mongoose.connect(config.mongoUri);
  if (await User.exists({ email })) throw new Error(`${email} already exists; use set-role to change its role`);
  await User.create({ name: parsed.data.name, email, passwordHash: await hashPassword(password), role: 'admin' });
  console.log(`Created admin ${email}`);
}

main()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
