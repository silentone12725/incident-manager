// Tiny expect() so tests read naturally without a test framework dependency.
const assert = require('node:assert/strict');

function expect(actual) {
  return {
    toBe: (v) => assert.equal(actual, v),
    toEqual: (v) => assert.deepEqual(actual, v),
    not: { toBeNull: () => assert.notEqual(actual, null) },
  };
}
module.exports = { expect };
