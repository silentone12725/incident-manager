// Strict parsers for security-related settings. Invalid values throw at load.

// Whole positive integers only; anything else falls back.
function positiveInteger(value, fallback) {
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return fallback;
  const n = Number(value.trim());
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

// false (no trust) or an exact number of trusted proxy hops. `true` is refused:
// it would trust any client-supplied X-Forwarded-For.
function parseTrustProxy(value) {
  const v = (value ?? '').trim().toLowerCase();
  if (v === '' || v === 'false') return 0;
  if (/^\d+$/.test(v)) return Number(v);
  throw new Error(`TRUST_PROXY must be a non-negative integer (number of proxies), got "${value}"`);
}

// Unset/empty -> defaultValue; otherwise only true or false.
function parseRegistrationEnabled(value, defaultValue) {
  const v = (value ?? '').trim().toLowerCase();
  if (v === '') return defaultValue;
  if (v === 'true') return true;
  if (v === 'false') return false;
  throw new Error(`REGISTRATION_ENABLED must be "true" or "false", got "${value}"`);
}

// Comma separated origins -> array (empty when unset).
function parseOrigins(value) {
  return (value ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

module.exports = { positiveInteger, parseTrustProxy, parseRegistrationEnabled, parseOrigins };
