import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
process.env.NODE_ENV = 'test';
const { sendApprovalEmail } = await import('../src/services/email.js');

test('email service reports simulated mode when no API key is configured', async () => {
  const oldKey = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  try {
    const result = await sendApprovalEmail({ to: 'employee@example.test', subject: 'Approved', text: 'Your leave was approved.' });
    assert.equal(result.status, 'simulated');
  } finally { if (oldKey) process.env.RESEND_API_KEY = oldKey; }
});

test('email service handles provider success', async (t) => {
  process.env.RESEND_API_KEY = 'test_key';
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ id: 'email_demo_1' }), { status: 200 }));
  t.after(() => { fetchMock.mock.restore(); delete process.env.RESEND_API_KEY; });
  const result = await sendApprovalEmail({ to: 'employee@example.test', subject: 'Approved', text: 'Your leave was approved.' });
  assert.equal(result.status, 'sent');
});

test('email service rejects provider errors without crashing the app', async (t) => {
  process.env.RESEND_API_KEY = 'test_key';
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ message: 'bad key' }), { status: 401 }));
  t.after(() => { fetchMock.mock.restore(); delete process.env.RESEND_API_KEY; });
  await assert.rejects(sendApprovalEmail({ to: 'employee@example.test', subject: 'Approved', text: 'Your leave was approved.' }), { status: 502 });
});
