/**
 * Live HTTP test for the previously-missing admin endpoint
 * GET /api/users/:id/sessions that the dashboard user detail overlay calls.
 */
const PORT = process.env.PORT || 3999;
const URL = `http://localhost:${PORT}`;

async function main() {
  const failures = [];

  const loginRes = await fetch(`${URL}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: 'smoke_admin', password: 'smoke-admin-pass-123456' }),
  });
  const loginData = await loginRes.json();
  if (!loginData.success) {
    console.error('FAIL login:', JSON.stringify(loginData).slice(0, 200));
    process.exit(1);
  }
  const token = loginData.data.loginToken;
  const userId = loginData.data.id;
  const headers = { 'x-user-token': token, 'Content-Type': 'application/json' };

  // GET /api/users (admin list)
  const listRes = await fetch(`${URL}/api/users`, { headers });
  const listData = await listRes.json();
  if (!listData.success) failures.push(`GET /api/users failed: ${JSON.stringify(listData).slice(0, 150)}`);
  else console.log(`ok  GET /api/users (${(listData.data || []).length} users)`);

  // GET /api/users/:id/sessions — the endpoint the dashboard overlay calls.
  // Self-sufficient: create a session owned by the login user, verify the
  // endpoint returns it, then clean it up. (The old version depended on the
  // bundled control DB still shipping the pair-test2 fixture row, which any
  // normal production cleanup breaks.)
  const ownedSessionId = 'smoke-admin-owned';
  const connectRes = await fetch(`${URL}/api/sessions/${ownedSessionId}/connect`, {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  });
  const connectData = await connectRes.json().catch(() => ({}));
  if (!connectRes.ok || !connectData.success) {
    failures.push(`POST /api/sessions/:id/connect (seed) failed: ${connectRes.status} ${JSON.stringify(connectData).slice(0, 150)}`);
  } else {
    console.log(`ok  POST /api/sessions/:id/connect seeded session ${ownedSessionId}`);
  }

  let foundOwned = false;
  if (connectData.success) {
    const res = await fetch(`${URL}/api/users/${userId}/sessions`, { headers });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success && (data.data || []).some((s) => s.sessionId === ownedSessionId)) {
      foundOwned = true;
      console.log(`ok  GET /api/users/:id/sessions returns owned sessions (user ${userId} owns ${ownedSessionId})`);
    } else {
      failures.push(`GET /api/users/:id/sessions never returned the owned session (last: ${res.status} ${JSON.stringify(data).slice(0, 200)})`);
    }
  }

  // Cleanup the seeded session so the test leaves no artifacts behind.
  if (connectData.success) {
    await fetch(`${URL}/api/sessions/${ownedSessionId}`, { method: 'DELETE', headers }).catch(() => {});
  }

  // /api/session-permissions (the other call in the same overlay)
  const permsRes = await fetch(`${URL}/api/session-permissions`, { headers });
  const permsData = await permsRes.json().catch(() => ({}));
  if (!permsRes.ok) failures.push(`GET /api/session-permissions failed (${permsRes.status})`);
  else console.log('ok  GET /api/session-permissions responds');

  console.log(failures.length ? `${failures.length} FAILURES:\n- ${failures.join('\n- ')}` : 'admin users routes OK');
  process.exit(failures.length ? 1 : 0);
}

main().catch((error) => {
  console.error('crash:', error.message);
  process.exit(1);
});
