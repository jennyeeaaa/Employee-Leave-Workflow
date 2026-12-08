
const request = require('supertest');
const bcrypt = require('bcryptjs');
const app = require('../server');
const db = require('../database/db');

const PASSWORD = 'testpassword123';

let employee;
let departmentHead;
let hr;
let employeeAgent;
let headAgent;
let hrAgent;

beforeEach(async () => {
    // Clear test records before every test.
    db.exec(`
        DELETE FROM notifications;
        DELETE FROM approvals;
        DELETE FROM leave_requests;
        DELETE FROM leave_balances;
        DELETE FROM departments;
        DELETE FROM users;
    `);

    const hashedPassword = await bcrypt.hash(PASSWORD, 10);

    // Create test department.
    db.prepare(`
        INSERT INTO departments (name)
        VALUES ('IT')
    `).run();

    // Create test employee.
    const employeeResult = db.prepare(`
        INSERT INTO users
        (full_name, email, password, role, department)
        VALUES (?, ?, ?, 'employee', 'IT')
    `).run(
        'Test Employee',
        'employee@test.com',
        hashedPassword
    );

    employee = employeeResult.lastInsertRowid;

    // Create test Department Head.
    const headResult = db.prepare(`
        INSERT INTO users
        (full_name, email, password, role, department)
        VALUES (?, ?, ?, 'department_head', 'IT')
    `).run(
        'Test Department Head',
        'head@test.com',
        hashedPassword
    );

    departmentHead = headResult.lastInsertRowid;

    // Assign Department Head to IT.
    db.prepare(`
        UPDATE departments
        SET head_user_id = ?
        WHERE name = 'IT'
    `).run(departmentHead);

    // Create test HR account.
    const hrResult = db.prepare(`
        INSERT INTO users
        (full_name, email, password, role, department)
        VALUES (?, ?, ?, 'hr', 'HR')
    `).run(
        'Test HR',
        'hr@test.com',
        hashedPassword
    );

    hr = hrResult.lastInsertRowid;

    // Get Vacation Leave type.
    const leaveType = db.prepare(`
        SELECT id
        FROM leave_types
        WHERE type_name = 'Vacation Leave'
    `).get();

    if (!leaveType) {
        throw new Error('Vacation Leave type was not found.');
    }

    // Give employee 5 Vacation Leave days.
    db.prepare(`
        INSERT INTO leave_balances
        (user_id, leave_type_id, total_days, used_days)
        VALUES (?, ?, 5, 0)
    `).run(employee, leaveType.id);

    // Create separate login sessions.
    employeeAgent = request.agent(app);
    headAgent = request.agent(app);
    hrAgent = request.agent(app);
});

async function login(agent, email) {
    const response = await agent
        .post('/api/auth/login')
        .send({
            email,
            password: PASSWORD
        });

    expect(response.statusCode).toBe(200);
}

async function submitTwoDayLeave() {
    await login(employeeAgent, 'employee@test.com');

    return employeeAgent
        .post('/api/leaves/')
        .send({
            leave_type: 'Vacation Leave',
            start_date: '2026-12-15',
            end_date: '2026-12-16',
            reason: 'Personal matters'
        });
}

describe('Employee Leave Approval Workflow', () => {

    test('should submit a leave request with Pending Department Head status', async () => {
        const response = await submitTwoDayLeave();

        expect(response.statusCode).toBe(201);
        expect(response.body.status).toBe('Pending Department Head');
        expect(response.body.totalDays).toBe(2);
        expect(response.body.requestId).toBeDefined();
    });

    test('should complete Department Head and HR approval and deduct leave balance', async () => {
        const submission = await submitTwoDayLeave();

        expect(submission.statusCode).toBe(201);

        const requestId = submission.body.requestId;

        // Department Head approves.
        await login(headAgent, 'head@test.com');

        const headReview = await headAgent
            .post(`/api/leaves/${requestId}/department-review`)
            .send({
                decision: 'Approved',
                remarks: 'Approved by Department Head'
            });

        expect(headReview.statusCode).toBe(200);
        expect(headReview.body.status).toBe('Pending HR');

        // HR gives final approval.
        await login(hrAgent, 'hr@test.com');

        const hrReview = await hrAgent
            .post(`/api/leaves/${requestId}/hr-review`)
            .send({
                decision: 'Approved',
                remarks: 'Final HR approval'
            });

        expect(hrReview.statusCode).toBe(200);
        expect(hrReview.body.status).toBe('Approved');

        // Verify final request status.
        const savedRequest = db.prepare(`
            SELECT status
            FROM leave_requests
            WHERE id = ?
        `).get(requestId);

        expect(savedRequest.status).toBe('Approved');

        // Verify leave balance deduction.
        const balance = db.prepare(`
            SELECT total_days, used_days
            FROM leave_balances
            WHERE user_id = ?
        `).get(employee);

        expect(balance.total_days).toBe(5);
        expect(balance.used_days).toBe(2);
    });

    test('should not deduct leave balance when Department Head rejects', async () => {
        const submission = await submitTwoDayLeave();

        expect(submission.statusCode).toBe(201);

        const requestId = submission.body.requestId;

        await login(headAgent, 'head@test.com');

        const response = await headAgent
            .post(`/api/leaves/${requestId}/department-review`)
            .send({
                decision: 'Rejected',
                remarks: 'Request rejected'
            });

        expect(response.statusCode).toBe(200);
        expect(response.body.status).toBe('Rejected');

        const balance = db.prepare(`
            SELECT used_days
            FROM leave_balances
            WHERE user_id = ?
        `).get(employee);

        expect(balance.used_days).toBe(0);
    });

    test('should reject HR approval when leave balance is insufficient', async () => {

        // Change employee balance to only 2 days.
        db.prepare(`
            UPDATE leave_balances
            SET total_days = 2, used_days = 0
            WHERE user_id = ?
        `).run(employee);

        await login(employeeAgent, 'employee@test.com');

        // Request 3 days despite having only 2 available days.
        const submission = await employeeAgent
            .post('/api/leaves/')
            .send({
                leave_type: 'Vacation Leave',
                start_date: '2026-12-15',
                end_date: '2026-12-17',
                reason: 'Personal matters'
            });

        expect(submission.statusCode).toBe(201);

        const requestId = submission.body.requestId;

        // Department Head approves first.
        await login(headAgent, 'head@test.com');

        const headReview = await headAgent
            .post(`/api/leaves/${requestId}/department-review`)
            .send({
                decision: 'Approved',
                remarks: 'Approved by Department Head'
            });

        expect(headReview.statusCode).toBe(200);
        expect(headReview.body.status).toBe('Pending HR');

        // HR attempts final approval.
        await login(hrAgent, 'hr@test.com');

        const hrReview = await hrAgent
            .post(`/api/leaves/${requestId}/hr-review`)
            .send({
                decision: 'Approved',
                remarks: 'Final review'
            });

        expect(hrReview.statusCode).toBe(400);
        expect(hrReview.body.message).toContain('Insufficient leave balance');

        // Request should remain pending HR.
        const savedRequest = db.prepare(`
            SELECT status
            FROM leave_requests
            WHERE id = ?
        `).get(requestId);

        expect(savedRequest.status).toBe('Pending HR');

        // Balance should remain unchanged.
        const balance = db.prepare(`
            SELECT total_days, used_days
            FROM leave_balances
            WHERE user_id = ?
        `).get(employee);

        expect(balance.total_days).toBe(2);
        expect(balance.used_days).toBe(0);
    });

    test('should prevent employees from approving leave requests', async () => {
        const submission = await submitTwoDayLeave();

        expect(submission.statusCode).toBe(201);

        const requestId = submission.body.requestId;

        const response = await employeeAgent
            .post(`/api/leaves/${requestId}/department-review`)
            .send({
                decision: 'Approved'
            });

        expect(response.statusCode).toBe(403);
        expect(response.body.message).toBe(
            'Access denied. Department Head only.'
        );
    });

});
