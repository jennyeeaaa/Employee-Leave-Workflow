
const express = require('express');
const db = require('../database/db');

const router = express.Router();

router.post('/', (req, res) => {
    try {
        // Check if employee is logged in
        if (!req.session.user) {
            return res.status(401).json({
                message: 'Please log in first.'
            });
        }

        const { leave_type, start_date, end_date, reason } = req.body;

        if (!leave_type || !start_date || !end_date || !reason) {
            return res.status(400).json({
                message: 'Please complete all fields.'
            });
        }

        // Validate dates
        const start = new Date(start_date + 'T00:00:00');
        const end = new Date(end_date + 'T00:00:00');

        if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) {
            return res.status(400).json({
                message: 'Invalid leave dates.'
            });
        }

        // Calculate inclusive calendar days
        const total_days = Math.floor(
            (end - start) / (1000 * 60 * 60 * 24)
        ) + 1;

        const leaveType = db.prepare(
            'SELECT id FROM leave_types WHERE type_name = ?'
        ).get(leave_type);

        if (!leaveType) {
            return res.status(400).json({
                message: 'Invalid leave type.'
            });
        }

        // Save leave request
        const result = db.prepare(`
            INSERT INTO leave_requests
            (user_id, leave_type_id, start_date, end_date, total_days, reason)
            VALUES (?, ?, ?, ?, ?, ?)
        `).run(
            req.session.user.id,
            leaveType.id,
            start_date,
            end_date,
            total_days,
            reason.trim()
        );

        res.status(201).json({
            message: 'Leave request submitted successfully!',
            requestId: result.lastInsertRowid,
            totalDays: total_days
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Failed to submit leave request.'
        });
    }
});


// Get leave history of the logged-in employee
router.get('/history', (req, res) => {
    try {
        if (!req.session.user) {
            return res.status(401).json({
                message: 'Please log in first.'
            });
        }

        const requests = db.prepare(`
            SELECT
                leave_types.type_name AS leave_type,
                leave_requests.start_date,
                leave_requests.end_date,
                leave_requests.total_days,
                leave_requests.reason,
                leave_requests.status
            FROM leave_requests
            JOIN leave_types
                ON leave_requests.leave_type_id = leave_types.id
            WHERE leave_requests.user_id = ?
            ORDER BY leave_requests.created_at DESC
        `).all(req.session.user.id);

        res.json({ requests });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Failed to retrieve leave history.'
        });
    }
});


// Get leave balance of the logged-in employee
router.get('/balance', (req, res) => {
    try {
        if (!req.session || !req.session.user) {
            return res.status(401).json({
                message: 'Please log in first.'
            });
        }

        const userId = req.session.user.id;

        // Create default balances for the employee if not yet existing
        const leaveTypes = db.prepare(
            'SELECT id FROM leave_types'
        ).all();

        const insertBalance = db.prepare(`
            INSERT OR IGNORE INTO leave_balances
            (user_id, leave_type_id, total_days, used_days)
            VALUES (?, ?, 15, 0)
        `);

        for (const type of leaveTypes) {
            insertBalance.run(userId, type.id);
        }

        // Retrieve employee leave balances
        const balances = db.prepare(`
            SELECT
                leave_types.type_name AS leave_type,
                leave_balances.total_days,
                leave_balances.used_days,
                (leave_balances.total_days - leave_balances.used_days)
                    AS remaining_days
            FROM leave_balances
            JOIN leave_types
                ON leave_balances.leave_type_id = leave_types.id
            WHERE leave_balances.user_id = ?
        `).all(userId);

        res.json({ balances });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Failed to retrieve leave balance.'
        });
    }
});


// Get pending leave requests for the Department Head
router.get('/pending-department', (req, res) => {
    try {
        if (!req.session || !req.session.user) {
            return res.status(401).json({
                message: 'Please log in first.'
            });
        }

        if (req.session.user.role !== 'department_head') {
            return res.status(403).json({
                message: 'Access denied. Department Head only.'
            });
        }

        const requests = db.prepare(`
            SELECT
                leave_requests.id,
                users.full_name AS employee,
                leave_types.type_name AS leave_type,
                leave_requests.start_date,
                leave_requests.end_date,
                leave_requests.total_days,
                leave_requests.reason
            FROM leave_requests
            JOIN users
                ON leave_requests.user_id = users.id
            JOIN leave_types
                ON leave_requests.leave_type_id = leave_types.id
            WHERE leave_requests.status = 'Pending Department Head'
              AND users.department = ?
            ORDER BY leave_requests.created_at ASC
        `).all(req.session.user.department);

        res.json({ requests });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Failed to retrieve pending requests.'
        });
    }
});


// Department Head approves or rejects a leave request
router.post('/:id/department-review', (req, res) => {
    try {
        if (!req.session || !req.session.user) {
            return res.status(401).json({
                message: 'Please log in first.'
            });
        }

        const user = req.session.user;

        if (user.role !== 'department_head') {
            return res.status(403).json({
                message: 'Access denied. Department Head only.'
            });
        }

        const { decision, remarks } = req.body;
        const requestId = Number(req.params.id);

        if (!Number.isInteger(requestId) || requestId <= 0) {
            return res.status(400).json({
                message: 'Invalid request ID.'
            });
        }

        if (!['Approved', 'Rejected'].includes(decision)) {
            return res.status(400).json({
                message: 'Invalid approval decision.'
            });
        }

        const review = db.transaction(() => {
            const request = db.prepare(`
                SELECT leave_requests.id, users.department
                FROM leave_requests
                JOIN users ON leave_requests.user_id = users.id
                WHERE leave_requests.id = ?
                  AND leave_requests.status = 'Pending Department Head'
            `).get(requestId);

            if (!request) {
                return 'NOT_FOUND';
            }

            if (request.department !== user.department) {
                return 'WRONG_DEPARTMENT';
            }

            db.prepare(`
                INSERT INTO approvals
                (request_id, approver_id, approval_level, decision, remarks)
                VALUES (?, ?, 'Department Head', ?, ?)
            `).run(
                requestId,
                user.id,
                decision,
                remarks || ''
            );

            const newStatus = decision === 'Approved'
                ? 'Pending HR'
                : 'Rejected';

            db.prepare(`
                UPDATE leave_requests
                SET status = ?
                WHERE id = ?
            `).run(newStatus, requestId);

            return newStatus;
        });

        const result = review();

        if (result === 'NOT_FOUND') {
            return res.status(404).json({
                message: 'Request not found or already reviewed.'
            });
        }

        if (result === 'WRONG_DEPARTMENT') {
            return res.status(403).json({
                message: 'You cannot review requests from another department.'
            });
        }

        res.json({
            message: decision === 'Approved'
                ? 'Request approved by Department Head. Forwarded to HR.'
                : 'Leave request rejected by Department Head.',
            status: result
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Failed to process department approval.'
        });
    }
});

// GET: View requests waiting for HR approval
router.get('/pending-hr', (req, res) => {
    if (!req.session.user) {
        return res.status(401).json({ message: 'Please log in first.' });
    }

    if (req.session.user.role !== 'hr') {
        return res.status(403).json({ message: 'HR access only.' });
    }

    const requests = db.prepare(`
        SELECT
            lr.id,
            u.full_name AS employee,
            u.department,
            lt.type_name AS leave_type,
            lr.start_date,
            lr.end_date,
            lr.total_days,
            lr.reason
        FROM leave_requests lr
        JOIN users u ON lr.user_id = u.id
        JOIN leave_types lt ON lr.leave_type_id = lt.id
        WHERE lr.status = 'Pending HR'
        ORDER BY lr.created_at ASC
    `).all();

    res.json({ requests });
});


// POST: HR final approval or rejection
router.post('/:id/hr-review', (req, res) => {
    if (!req.session.user) {
        return res.status(401).json({ message: 'Please log in first.' });
    }

    if (req.session.user.role !== 'hr') {
        return res.status(403).json({ message: 'HR access only.' });
    }

    const requestId = Number(req.params.id);
    const { decision, remarks } = req.body;

    if (!Number.isInteger(requestId) || requestId <= 0) {
        return res.status(400).json({ message: 'Invalid request ID.' });
    }

    if (!['Approved', 'Rejected'].includes(decision)) {
        return res.status(400).json({ message: 'Invalid decision.' });
    }

    try {
        const review = db.transaction(() => {
            const leaveRequest = db.prepare(`
                SELECT *
                FROM leave_requests
                WHERE id = ? AND status = 'Pending HR'
            `).get(requestId);

            if (!leaveRequest) {
                return {
                    success: false,
                    message: 'Request not found or already reviewed.'
                };
            }

            if (decision === 'Approved') {
                let balance = db.prepare(`
                    SELECT *
                    FROM leave_balances
                    WHERE user_id = ? AND leave_type_id = ?
                `).get(leaveRequest.user_id, leaveRequest.leave_type_id);

                // Create a default balance if none exists.
                // 15 days is a temporary sample value.
                if (!balance) {
                    db.prepare(`
                        INSERT INTO leave_balances
                        (user_id, leave_type_id, total_days, used_days)
                        VALUES (?, ?, 15, 0)
                    `).run(
                        leaveRequest.user_id,
                        leaveRequest.leave_type_id
                    );

                    balance = db.prepare(`
                        SELECT *
                        FROM leave_balances
                        WHERE user_id = ? AND leave_type_id = ?
                    `).get(
                        leaveRequest.user_id,
                        leaveRequest.leave_type_id
                    );
                }

                const remainingDays = balance.total_days - balance.used_days;

                if (remainingDays < leaveRequest.total_days) {
                    return {
                        success: false,
                        message: `Insufficient leave balance. Remaining days: ${remainingDays}.`
                    };
                }

                // Deduct leave days only after HR approves.
                db.prepare(`
                    UPDATE leave_balances
                    SET used_days = used_days + ?
                    WHERE user_id = ? AND leave_type_id = ?
                `).run(
                    leaveRequest.total_days,
                    leaveRequest.user_id,
                    leaveRequest.leave_type_id
                );
            }

            db.prepare(`
                INSERT INTO approvals
                (request_id, approver_id, approval_level, decision, remarks, approved_at)
                VALUES (?, ?, 'HR', ?, ?, CURRENT_TIMESTAMP)
            `).run(
                requestId,
                req.session.user.id,
                decision,
                remarks || ''
            );

            db.prepare(`
                UPDATE leave_requests
                SET status = ?
                WHERE id = ?
            `).run(decision, requestId);

            return {
                success: true,
                message: decision === 'Approved'
                    ? 'Leave request approved by HR. Leave balance updated.'
                    : 'Leave request rejected by HR.'
            };
        });

        const result = review();

        if (!result.success) {
            return res.status(400).json({ message: result.message });
        }

        res.json({ message: result.message });

    } catch (error) {
        console.error('HR review error:', error);
        res.status(500).json({
            message: 'Unable to process HR approval.'
        });
    }
});

// GET: View requests waiting for HR approval
router.get('/pending-hr', (req, res) => {
    if (!req.session.user) {
        return res.status(401).json({ message: 'Please log in first.' });
    }

    if (req.session.user.role !== 'hr') {
        return res.status(403).json({ message: 'HR access only.' });
    }

    const requests = db.prepare(`
        SELECT
            lr.id,
            u.full_name AS employee,
            u.department,
            lt.type_name AS leave_type,
            lr.start_date,
            lr.end_date,
            lr.total_days,
            lr.reason
        FROM leave_requests lr
        JOIN users u ON lr.user_id = u.id
        JOIN leave_types lt ON lr.leave_type_id = lt.id
        WHERE lr.status = 'Pending HR'
        ORDER BY lr.created_at ASC
    `).all();

    res.json({ requests });
});


// POST: HR final approval or rejection
router.post('/:id/hr-review', (req, res) => {
    if (!req.session.user) {
        return res.status(401).json({ message: 'Please log in first.' });
    }

    if (req.session.user.role !== 'hr') {
        return res.status(403).json({ message: 'HR access only.' });
    }

    const requestId = Number(req.params.id);
    const { decision, remarks } = req.body;

    if (!Number.isInteger(requestId) || requestId <= 0) {
        return res.status(400).json({ message: 'Invalid request ID.' });
    }

    if (!['Approved', 'Rejected'].includes(decision)) {
        return res.status(400).json({ message: 'Invalid decision.' });
    }

    try {
        const review = db.transaction(() => {
            const leaveRequest = db.prepare(`
                SELECT *
                FROM leave_requests
                WHERE id = ? AND status = 'Pending HR'
            `).get(requestId);

            if (!leaveRequest) {
                return {
                    success: false,
                    message: 'Request not found or already reviewed.'
                };
            }

            if (decision === 'Approved') {
                let balance = db.prepare(`
                    SELECT *
                    FROM leave_balances
                    WHERE user_id = ? AND leave_type_id = ?
                `).get(leaveRequest.user_id, leaveRequest.leave_type_id);

                // Create a default balance if none exists.
                // 15 days is a temporary sample value.
                if (!balance) {
                    db.prepare(`
                        INSERT INTO leave_balances
                        (user_id, leave_type_id, total_days, used_days)
                        VALUES (?, ?, 15, 0)
                    `).run(
                        leaveRequest.user_id,
                        leaveRequest.leave_type_id
                    );

                    balance = db.prepare(`
                        SELECT *
                        FROM leave_balances
                        WHERE user_id = ? AND leave_type_id = ?
                    `).get(
                        leaveRequest.user_id,
                        leaveRequest.leave_type_id
                    );
                }

                const remainingDays = balance.total_days - balance.used_days;

                if (remainingDays < leaveRequest.total_days) {
                    return {
                        success: false,
                        message: `Insufficient leave balance. Remaining days: ${remainingDays}.`
                    };
                }

                // Deduct leave days only after HR approves.
                db.prepare(`
                    UPDATE leave_balances
                    SET used_days = used_days + ?
                    WHERE user_id = ? AND leave_type_id = ?
                `).run(
                    leaveRequest.total_days,
                    leaveRequest.user_id,
                    leaveRequest.leave_type_id
                );
            }

            db.prepare(`
                INSERT INTO approvals
                (request_id, approver_id, approval_level, decision, remarks, approved_at)
                VALUES (?, ?, 'HR', ?, ?, CURRENT_TIMESTAMP)
            `).run(
                requestId,
                req.session.user.id,
                decision,
                remarks || ''
            );

            db.prepare(`
                UPDATE leave_requests
                SET status = ?
                WHERE id = ?
            `).run(decision, requestId);

            return {
                success: true,
                message: decision === 'Approved'
                    ? 'Leave request approved by HR. Leave balance updated.'
                    : 'Leave request rejected by HR.'
            };
        });

        const result = review();

        if (!result.success) {
            return res.status(400).json({ message: result.message });
        }

        res.json({ message: result.message });

    } catch (error) {
        console.error('HR review error:', error);
        res.status(500).json({
            message: 'Unable to process HR approval.'
        });
    }
});
module.exports = router;
