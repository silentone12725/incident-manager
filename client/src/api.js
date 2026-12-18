// The session lives in an httpOnly cookie, so no token is handled here.
const CSRF = { 'X-Requested-With': 'incident-manager' };
const NO_SIGNOUT = ['/auth/login', '/auth/token', '/auth/register'];

let onUnauthorized = null;
export const setUnauthorizedHandler = (fn) => {
  onUnauthorized = fn;
};

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...CSRF },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // A failed login/register shows its own error; any other 401 means the session ended.
    if (res.status === 401 && onUnauthorized && !NO_SIGNOUT.includes(path)) onUnauthorized();
    const detail = data.details ? ': ' + data.details.map((d) => d.message).join(', ') : '';
    const err = new Error((data.error || 'Request failed') + detail);
    err.status = res.status;
    throw err;
  }
  return data;
}
