const bcrypt = require('bcryptjs');

// The one place passwords are hashed. The dummy hash uses the same cost, so
// comparing against it for an unknown email takes about as long as a real check.
const BCRYPT_COST = 10;
const hashPassword = (password) => bcrypt.hash(password, BCRYPT_COST);
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', BCRYPT_COST);

module.exports = { BCRYPT_COST, hashPassword, DUMMY_HASH };
