import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
const { default: app } = await import('../src/app.js');
const nativeFetch = globalThis.fetch;

async function withServer(callback) {
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  try { await callback(`http://127.0.0.1:${address.port}`); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

test('GET / redirects to the login page', async () => {
  await withServer(async (base) => {
    const response = await nativeFetch(base, { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/login.html');
  });
});

test('GET /api/holidays returns JSON from the mocked Nager.Date API', async (t) => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify([
    { date: '2026-12-25', localName: 'Christmas Day', name: 'Christmas Day' }
  ]), { status: 200 }));
  t.after(() => fetchMock.mock.restore());
  await withServer(async (base) => {
    const response = await nativeFetch(`${base}/api/holidays?year=2026`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.holidays[0].date, '2026-12-25');
  });
});

test('GET /api/holidays returns 400 for an invalid year', async () => {
  await withServer(async (base) => {
    const response = await nativeFetch(`${base}/api/holidays?year=1800`);
    const body = await response.json();
    assert.equal(response.status, 400);
    assert.ok(body.error);
  });
});

test('GET /api/not-a-real-route returns a JSON 404', async () => {
  await withServer(async (base) => {
    const response = await nativeFetch(`${base}/api/not-a-real-route`);
    const body = await response.json();
    assert.equal(response.status, 404);
    assert.equal(typeof body.error, 'string');
  });
});

test('POST /api/leaves requires authentication', async () => {
  await withServer(async (base) => {
    const response = await nativeFetch(`${base}/api/leaves`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ leave_type: 'Vacation Leave', start_date: '2026-12-10', end_date: '2026-12-10', reason: 'Demo' })
    });
    assert.equal(response.status, 401);
  });
});


test('System Admin authentication endpoints are no longer available', async () => {
  await withServer(async (base) => {
    const response = await nativeFetch(`${base}/api/auth/admin-login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin@example.test', password: 'not-a-real-password' })
    });
    assert.equal(response.status, 404);
  });
});

test('GET /api/leaves/history requires a signed-in user', async () => {
  await withServer(async (base) => {
    const response = await nativeFetch(`${base}/api/leaves/history`);
    assert.equal(response.status, 401);
  });
});
