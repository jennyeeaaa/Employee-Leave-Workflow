import test, { beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import bcrypt from 'bcryptjs';
process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
const { default: app } = await import('../src/app.js');
const { default: db } = await import('../src/db/db.js');
const nativeFetch = globalThis.fetch;
const PASSWORD = 'testpassword123';
let employeeId;
let hrId;
let hrReviewerId;

beforeEach(async () => {
  mock.restoreAll();
  mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify([]), { status: 200 }));
  db.exec(`DELETE FROM notifications; DELETE FROM approvals; DELETE FROM leave_requests; DELETE FROM leave_balances; DELETE FROM departments; DELETE FROM users;`);
  const hash = await bcrypt.hash(PASSWORD, 4);
  db.prepare("INSERT INTO departments (name) VALUES ('IT'), ('Human Resources')").run();
  employeeId = Number(db.prepare("INSERT INTO users (full_name,email,password,role,department) VALUES ('Test Employee','employee@test.com',?,'employee','IT')").run(hash).lastInsertRowid);
  const headId = Number(db.prepare("INSERT INTO users (full_name,email,password,role,department) VALUES ('Test Head','head@test.com',?,'department_head','IT')").run(hash).lastInsertRowid);
  db.prepare("UPDATE departments SET head_user_id=? WHERE name='IT'").run(headId);
  const hrHeadId = Number(db.prepare("INSERT INTO users (full_name,email,password,role,department) VALUES ('Test HR Head','hrhead@test.com',?,'department_head','Human Resources')").run(hash).lastInsertRowid);
  db.prepare("UPDATE departments SET head_user_id=? WHERE name='Human Resources'").run(hrHeadId);
  hrId = Number(db.prepare("INSERT INTO users (full_name,email,password,role,department) VALUES ('Test HR','hr@test.com',?,'hr','Human Resources')").run(hash).lastInsertRowid);
  hrReviewerId = Number(db.prepare("INSERT INTO users (full_name,email,password,role,department) VALUES ('Second HR','hr2@test.com',?,'hr','Human Resources')").run(hash).lastInsertRowid);
  const leaveTypeId = db.prepare("SELECT id FROM leave_types WHERE type_name='Vacation Leave'").get().id;
  db.prepare('INSERT INTO leave_balances (user_id,leave_type_id,total_days,used_days) VALUES (?,?,5,0)').run(employeeId, leaveTypeId);
});

afterEach(() => mock.restoreAll());

async function withServer(callback) {
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await callback(base); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

async function login(base, email) {
  const response = await nativeFetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD })
  });
  assert.equal(response.status, 200);
  const cookies = response.headers.getSetCookie();
  assert.ok(cookies.length > 0, 'login should issue a session cookie');
  return cookies.map((value) => value.split(';')[0]).join('; ');
}

async function send(base, cookie, path, body, method = 'POST') {
  return nativeFetch(`${base}${path}`, {
    method, headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

async function submitLeave(base, cookie, endDate = '2026-12-16') {
  return send(base, cookie, '/api/leaves', {
    leave_type: 'Vacation Leave', start_date: '2026-12-15', end_date: endDate, reason: 'Personal matters'
  });
}

test('employee submits a leave request and it waits for Department Head', async () => {
  await withServer(async (base) => {
    const cookie = await login(base, 'employee@test.com');
    const response = await submitLeave(base, cookie);
    const body = await response.json();
    assert.equal(response.status, 201);
    assert.equal(body.status, 'Pending Department Head');
    assert.equal(body.totalDays, 2);
    assert.ok(body.requestId);
  });
});


test('HR Staff leave request is finally approved by the HR Department Head', async () => {
  await withServer(async (base) => {
    const leaveTypeId = db.prepare(
      "SELECT id FROM leave_types WHERE type_name='Vacation Leave'"
    ).get().id;

    db.prepare(`
      INSERT INTO leave_balances
        (user_id, leave_type_id, total_days, used_days)
      VALUES (?, ?, 5, 0)
    `).run(hrId, leaveTypeId);

    const hrCookie = await login(base, 'hr@test.com');
    const submission = await submitLeave(base, hrCookie);
    const body = await submission.json();

    assert.equal(submission.status, 201);
    assert.equal(body.status, 'Pending Department Head');

    const hrHeadCookie = await login(base, 'hrhead@test.com');

    const pending = await nativeFetch(
      `${base}/api/leaves/pending-department`,
      { headers: { cookie: hrHeadCookie } }
    );

    const pendingBody = await pending.json();

    assert.equal(pending.status, 200);
    assert.ok(
      pendingBody.requests.some(request => request.employee === 'Test HR')
    );

    const headReview = await send(
      base,
      hrHeadCookie,
      `/api/leaves/${body.requestId}/department-review`,
      {
        decision: 'Approved',
        remarks: 'HR department head approved.'
      }
    );

    assert.equal(headReview.status, 200);

    const reviewBody = await headReview.json();

    assert.equal(reviewBody.status, 'Approved');
    assert.equal(
      reviewBody.message.includes('Leave balance updated'),
      true
    );

    const balance = db.prepare(`
      SELECT used_days
      FROM leave_balances
      WHERE user_id = ?
    `).get(hrId);

    assert.equal(balance.used_days, 2);

    const secondHrCookie = await login(base, 'hr2@test.com');

    const hrQueue = await nativeFetch(
      `${base}/api/leaves/pending-hr`,
      { headers: { cookie: secondHrCookie } }
    );

    const hrQueueBody = await hrQueue.json();

    assert.equal(hrQueue.status, 200);
    assert.equal(
      hrQueueBody.requests.some(request => request.id === body.requestId),
      false
    );
  });
});

test('Department Head then HR approve and balance is deducted', async () => {
  await withServer(async (base) => {
    const employeeCookie = await login(base, 'employee@test.com');
    const submission = await submitLeave(base, employeeCookie);
    const { requestId } = await submission.json();
    const headCookie = await login(base, 'head@test.com');
    const headReview = await send(base, headCookie, `/api/leaves/${requestId}/department-review`, { decision: 'Approved', remarks: 'Department Head approved.' });
    assert.equal(headReview.status, 200);
    assert.equal((await headReview.json()).status, 'Pending HR');
    const hrCookie = await login(base, 'hr@test.com');
    const hrReview = await send(base, hrCookie, `/api/leaves/${requestId}/hr-review`, { decision: 'Approved', remarks: 'Final HR approval.' });
    assert.equal(hrReview.status, 200);
    assert.equal((await hrReview.json()).status, 'Approved');
    const balance = db.prepare('SELECT used_days FROM leave_balances WHERE user_id=?').get(employeeId);
    assert.equal(balance.used_days, 2);
  });
});

test('Department Head rejection does not deduct leave balance', async () => {
  await withServer(async (base) => {
    const employeeCookie = await login(base, 'employee@test.com');
    const submission = await submitLeave(base, employeeCookie);
    const { requestId } = await submission.json();
    const headCookie = await login(base, 'head@test.com');
    const response = await send(base, headCookie, `/api/leaves/${requestId}/department-review`, { decision: 'Rejected', remarks: 'Not approved.' });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'Rejected');
    assert.equal(db.prepare('SELECT used_days FROM leave_balances WHERE user_id=?').get(employeeId).used_days, 0);
  });
});

test('HR cannot approve a request when the employee balance is insufficient', async () => {
  await withServer(async (base) => {
    db.prepare('UPDATE leave_balances SET total_days=1 WHERE user_id=?').run(employeeId);
    const employeeCookie = await login(base, 'employee@test.com');
    const submission = await submitLeave(base, employeeCookie);
    const { requestId } = await submission.json();
    const headCookie = await login(base, 'head@test.com');
    await send(base, headCookie, `/api/leaves/${requestId}/department-review`, { decision: 'Approved' });
    const hrCookie = await login(base, 'hr@test.com');
    const response = await send(base, hrCookie, `/api/leaves/${requestId}/hr-review`, { decision: 'Approved' });
    const body = await response.json();
    assert.equal(response.status, 400);
    assert.match(body.message, /Insufficient leave balance/);
    assert.equal(db.prepare('SELECT status FROM leave_requests WHERE id=?').get(requestId).status, 'Pending HR');
    assert.equal(db.prepare('SELECT used_days FROM leave_balances WHERE user_id=?').get(employeeId).used_days, 0);
  });
});

test('employee cannot approve a leave request', async () => {
  await withServer(async (base) => {
    const employeeCookie = await login(base, 'employee@test.com');
    const submission = await submitLeave(base, employeeCookie);
    const { requestId } = await submission.json();
    const response = await send(base, employeeCookie, `/api/leaves/${requestId}/department-review`, { decision: 'Approved' });
    assert.equal(response.status, 403);
  });
});

test('employee can read, edit and cancel an unreviewed request', async () => {
  await withServer(async (base) => {
    const cookie = await login(base, 'employee@test.com');
    const submission = await submitLeave(base, cookie);
    const { requestId } = await submission.json();
    const read = await nativeFetch(`${base}/api/leaves/${requestId}`, { headers: { cookie } });
    assert.equal(read.status, 200);
    const update = await send(base, cookie, `/api/leaves/${requestId}`, {
      leave_type: 'Vacation Leave', start_date: '2026-12-17', end_date: '2026-12-18', reason: 'Updated personal matters'
    }, 'PUT');
    assert.equal(update.status, 200);
    assert.equal((await update.json()).totalDays, 2);
    const remove = await send(base, cookie, `/api/leaves/${requestId}`, undefined, 'DELETE');
    assert.equal(remove.status, 204);
    assert.equal(db.prepare('SELECT id FROM leave_requests WHERE id=?').get(requestId), undefined);
  });
});

test('leave request creation rejects invalid fields with HTTP 400', async () => {
  await withServer(async (base) => {
    const cookie = await login(base, 'employee@test.com');
    const response = await send(base, cookie, '/api/leaves', {
      leave_type: 'Vacation Leave', start_date: '2026-12-20', end_date: '2026-12-15', reason: 'x'
    });
    const body = await response.json();
    assert.equal(response.status, 400);
    assert.equal(typeof body.error, 'string');
  });
});


