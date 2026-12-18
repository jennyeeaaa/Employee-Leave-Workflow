import express from 'express';
import db from '../db/db.js';
import zlib from 'node:zlib';
import { calculateLeaveDays } from '../services/holidays.js';
import { sendApprovalEmail } from '../services/email.js';
import { validateLeaveForm } from '../services/leave-validation.js';

const router = express.Router();

// Minimal XLSX writer using Node built-ins (no third-party export dependency).
function makeXlsx(sheets) {
    const esc = value => String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

    const col = n => {
        let out = '';
        while (n) {
            const r = (n - 1) % 26;
            out = String.fromCharCode(65 + r) + out;
            n = Math.floor((n - 1) / 26);
        }
        return out;
    };

    const sheetXml = rows =>
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>${rows.map((row, ri) =>
            `<row r="${ri + 1}">${row.map((v, ci) => {
                const ref = col(ci + 1) + (ri + 1);
                return typeof v === 'number' && Number.isFinite(v)
                    ? `<c r="${ref}"><v>${v}</v></c>`
                    : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
            }).join('')}</row>`
        ).join('')}</sheetData></worksheet>`;

    const files = [
        ['[Content_Types].xml',
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
            <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
            <Default Extension="xml" ContentType="application/xml"/>
            <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
            ${sheets.map((_, i) =>
                `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
            ).join('')}
            </Types>`],

        ['_rels/.rels',
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
            <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
            </Relationships>`],

        ['xl/workbook.xml',
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
            <sheets>${sheets.map((sh, i) =>
                `<sheet name="${esc(sh.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
            ).join('')}</sheets></workbook>`],

        ['xl/_rels/workbook.xml.rels',
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
            ${sheets.map((_, i) =>
                `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
            ).join('')}
            </Relationships>`]
    ];

    sheets.forEach((sh, i) =>
        files.push([`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sh.rows)])
    );

    const crcTable = Array.from({ length: 256 }, (_, n) => {
        let c = n;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        return c >>> 0;
    });

    const crc32 = b => {
        let c = 0xffffffff;
        for (const x of b) {
            c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
        }
        return (c ^ 0xffffffff) >>> 0;
    };

    const locals = [];
    const centrals = [];
    let offset = 0;

    for (const [name, content] of files) {
        const nb = Buffer.from(name);
        const raw = Buffer.from(content);
        const packed = zlib.deflateRawSync(raw);
        const crc = crc32(raw);

        const lh = Buffer.alloc(30);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(20, 4);
        lh.writeUInt16LE(8, 8);
        lh.writeUInt32LE(crc, 14);
        lh.writeUInt32LE(packed.length, 18);
        lh.writeUInt32LE(raw.length, 22);
        lh.writeUInt16LE(nb.length, 26);

        locals.push(lh, nb, packed);

        const ch = Buffer.alloc(46);
        ch.writeUInt32LE(0x02014b50, 0);
        ch.writeUInt16LE(20, 4);
        ch.writeUInt16LE(20, 6);
        ch.writeUInt16LE(8, 10);
        ch.writeUInt32LE(crc, 16);
        ch.writeUInt32LE(packed.length, 20);
        ch.writeUInt32LE(raw.length, 24);
        ch.writeUInt16LE(nb.length, 28);
        ch.writeUInt32LE(offset, 42);

        centrals.push(ch, nb);
        offset += lh.length + nb.length + packed.length;
    }

    const central = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(central.length, 12);
    end.writeUInt32LE(offset, 16);

    return Buffer.concat([...locals, central, end]);
}

// Create and route in-app notifications.
function createNotification(userId, requestId, title, message) {
    db.prepare(`
        INSERT INTO notifications (user_id, request_id, title, message)
        VALUES (?, ?, ?, ?)
    `).run(userId, requestId || null, title, message);

    const recipient = db.prepare(
        'SELECT email FROM users WHERE id = ?'
    ).get(userId);

    if (recipient?.email) {
        void sendApprovalEmail({
            to: recipient.email,
            subject: title,
            text: message
        })
            .then(result => {
                if (result.status === 'sent') {
                    console.log(`Approval email sent: ${result.id}`);
                }
            })
            .catch(error => {
                console.error(
                    'Approval email could not be sent:',
                    error.message
                );
            });
    }
}

function notifyDepartmentHeads(
    department,
    excludedUserId,
    requestId,
    title,
    message,
    allDepartments = false
) {
    const heads = db.prepare(`
        SELECT u.id
        FROM departments d
        JOIN users u ON u.id = d.head_user_id
        WHERE d.name = ? COLLATE NOCASE
          AND d.status = 'Active'
          AND u.status = 'Active'
          AND u.id != ?
    `).all(department, excludedUserId);

    heads.forEach(head =>
        createNotification(head.id, requestId, title, message)
    );
}

function notifyHR(excludedUserId, requestId, title, message) {
    const staff = db.prepare(`
        SELECT id
        FROM users
        WHERE role = 'hr' AND id != ?
    `).all(excludedUserId);

    staff.forEach(person =>
        createNotification(person.id, requestId, title, message)
    );
}

// Synchronize used leave credits with all approved leave requests.
// This prevents missing or duplicated deductions in reports.
function syncUsedLeaveBalances(userId) {
    db.prepare(`
        UPDATE leave_balances
        SET used_days = COALESCE((
            SELECT SUM(lr.total_days)
            FROM leave_requests lr
            WHERE lr.user_id = leave_balances.user_id
              AND lr.leave_type_id = leave_balances.leave_type_id
              AND lr.status = 'Approved'
        ), 0)
        WHERE user_id = ?
    `).run(userId);
}

// Helper: Create default balance and deduct approved leave days.
function deductLeaveBalance(request) {
    // First synchronize existing approved requests.
    syncUsedLeaveBalances(request.user_id);

    let balance = db.prepare(`
        SELECT *
        FROM leave_balances
        WHERE user_id = ? AND leave_type_id = ?
    `).get(request.user_id, request.leave_type_id);

    if (!balance) {
        db.prepare(`
            INSERT INTO leave_balances
                (user_id, leave_type_id, total_days, used_days)
            VALUES (
                ?,
                ?,
                COALESCE(
                    (SELECT annual_days
                     FROM leave_credit_settings
                     WHERE leave_type_id = ?),
                    15
                ),
                0
            )
        `).run(
            request.user_id,
            request.leave_type_id,
            request.leave_type_id
        );

        balance = db.prepare(`
            SELECT *
            FROM leave_balances
            WHERE user_id = ? AND leave_type_id = ?
        `).get(request.user_id, request.leave_type_id);
    }

    const remaining = balance.total_days - balance.used_days;

    if (remaining < request.total_days) {
        throw new Error(
            `Insufficient leave balance. Remaining days: ${remaining}.`
        );
    }

    db.prepare(`
        UPDATE leave_balances
        SET used_days = used_days + ?
        WHERE user_id = ? AND leave_type_id = ?
    `).run(
        request.total_days,
        request.user_id,
        request.leave_type_id
    );
}

// Submit leave request.
router.post('/', async (req, res) => {
    try {
        if (!req.session.user) {
            return res.status(401).json({
                message: 'Please log in first.'
            });
        }

        const { leave_type, start_date, end_date, reason } = req.body;
        const user = req.session.user;
        const validation = validateLeaveForm(req.body);

        if (!validation.valid) {
            return res.status(400).json({
                message: validation.error
            });
        }

        if (!leave_type || !start_date || !end_date || !reason) {
            return res.status(400).json({
                message: 'Please complete all fields.'
            });
        }

        if (!['employee', 'department_head', 'hr'].includes(user.role)) {
            return res.status(403).json({
                message: 'Invalid user role.'
            });
        }

        const isValidDate = value => {
            if (
                typeof value !== 'string' ||
                !/^\d{4}-\d{2}-\d{2}$/.test(value)
            ) {
                return false;
            }

            const date = new Date(value + 'T00:00:00.000Z');

            return !Number.isNaN(date.getTime()) &&
                date.toISOString().slice(0, 10) === value;
        };

        if (
            !isValidDate(start_date) ||
            !isValidDate(end_date) ||
            end_date < start_date
        ) {
            return res.status(400).json({
                message: 'Invalid leave dates. Please enter valid dates and make sure the end date is not earlier than the start date.'
            });
        }

        const totalDays = await calculateLeaveDays(
            start_date,
            end_date
        );

        if (totalDays < 1) {
            return res.status(400).json({
                message: 'The selected dates contain no working days after weekends and Philippine holidays are excluded.'
            });
        }

        const leaveType = db.prepare(`
            SELECT id
            FROM leave_types
            WHERE type_name = ?
        `).get(leave_type);

        if (!leaveType) {
            return res.status(400).json({
                message: 'Invalid leave type.'
            });
        }

        const initialStatus = user.role === 'department_head'
            ? 'Pending HR'
            : 'Pending Department Head';

        const result = db.prepare(`
            INSERT INTO leave_requests
                (user_id, leave_type_id, start_date, end_date,
                 total_days, reason, status)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
            user.id,
            leaveType.id,
            start_date,
            end_date,
            totalDays,
            reason.trim(),
            initialStatus
        );

        if (user.role === 'department_head') {
            notifyHR(
                user.id,
                result.lastInsertRowid,
                'Leave request awaiting HR review',
                `${user.full_name} submitted a leave request that needs HR review.`
            );
        } else if (user.role === 'hr') {
            notifyDepartmentHeads(
                user.department,
                user.id,
                result.lastInsertRowid,
                'HR leave request awaiting review',
                `${user.full_name} submitted a leave request that needs your review.`
            );
        } else {
            notifyDepartmentHeads(
                user.department,
                user.id,
                result.lastInsertRowid,
                'New leave request',
                `${user.full_name} submitted a leave request that needs your review.`
            );
        }

        res.status(201).json({
            message: 'Leave request submitted successfully!',
            requestId: result.lastInsertRowid,
            totalDays,
            status: initialStatus
        });

    } catch (error) {
        console.error(error);

        res.status(error.status || 500).json({
            message: error.status
                ? error.message
                : 'Failed to submit leave request.'
        });
    }
});

// Leave history.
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

// ==========================================
// EMPLOYEE-DRAWN SIGNATURE API
// ==========================================

// Get the logged-in employee's saved signature.
router.get('/signature', (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({
            message: 'Please log in first.'
        });
    }

    if (req.session.user.role !== 'employee') {
        return res.status(403).json({
            message: 'Only employees can access this signature.'
        });
    }

    try {
        const signature = db.prepare(`
            SELECT signature_data, updated_at
            FROM user_signatures
            WHERE user_id = ?
        `).get(req.session.user.id);

        res.json({
            signature: signature?.signature_data || null,
            updatedAt: signature?.updated_at || null
        });
    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Failed to retrieve signature.'
        });
    }
});

// Save or replace the logged-in employee's signature.
router.put('/signature', (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({
            message: 'Please log in first.'
        });
    }

    if (req.session.user.role !== 'employee') {
        return res.status(403).json({
            message: 'Only employees can save a signature.'
        });
    }

    const signatureData = req.body?.signatureData;

    if (
        typeof signatureData !== 'string' ||
        signatureData.length > 90000 ||
        !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(signatureData)
    ) {
        return res.status(400).json({
            message: 'Please provide a valid PNG signature.'
        });
    }

    try {
        const imageBuffer = Buffer.from(
            signatureData.split(',')[1],
            'base64'
        );

        const pngHeader = Buffer.from([
            0x89, 0x50, 0x4E, 0x47,
            0x0D, 0x0A, 0x1A, 0x0A
        ]);

        if (
            imageBuffer.length === 0 ||
            imageBuffer.length > 65000 ||
            !imageBuffer.subarray(0, 8).equals(pngHeader)
        ) {
            return res.status(400).json({
                message: 'Invalid or oversized signature image.'
            });
        }

        db.prepare(`
            INSERT INTO user_signatures
                (user_id, signature_data, updated_at)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(user_id)
            DO UPDATE SET
                signature_data = excluded.signature_data,
                updated_at = CURRENT_TIMESTAMP
        `).run(req.session.user.id, signatureData);

        res.json({
            message: 'Your signature has been saved successfully.'
        });
    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Failed to save signature.'
        });
    }
});

// Clear the logged-in employee's saved signature.
router.delete('/signature', (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({
            message: 'Please log in first.'
        });
    }

    if (req.session.user.role !== 'employee') {
        return res.status(403).json({
            message: 'Only employees can clear a signature.'
        });
    }

    try {
        db.prepare(`
            DELETE FROM user_signatures
            WHERE user_id = ?
        `).run(req.session.user.id);

        res.json({
            message: 'Your saved signature has been cleared.'
        });
    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Failed to clear signature.'
        });
    }
});

// Leave balance.
router.get('/balance', (req, res) => {
    try {
        if (!req.session.user) {
            return res.status(401).json({
                message: 'Please log in first.'
            });
        }

        const userId = req.session.user.id;

        const leaveTypes = db.prepare(
            'SELECT id FROM leave_types'
        ).all();

        const insertBalance = db.prepare(`
            INSERT OR IGNORE INTO leave_balances
                (user_id, leave_type_id, total_days, used_days)
            VALUES (
                ?,
                ?,
                COALESCE(
                    (SELECT annual_days
                     FROM leave_credit_settings
                     WHERE leave_type_id = ?),
                    15
                ),
                0
            )
        `);

        for (const type of leaveTypes) {
            insertBalance.run(userId, type.id, type.id);
        }

        // Correct existing balances using approved requests.
        syncUsedLeaveBalances(userId);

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

// Department Head: View pending requests.
router.get('/pending-department', (req, res) => {
    try {
        if (!req.session.user) {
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
                lr.id,
                u.full_name AS employee,
                u.department,
                u.role AS requester_role,
                lt.type_name AS leave_type,
                lr.start_date,
                lr.end_date,
                lr.total_days,
                lr.reason
            FROM leave_requests lr
            JOIN users u ON lr.user_id = u.id
            JOIN leave_types lt ON lr.leave_type_id = lt.id
            WHERE lr.status = 'Pending Department Head'
              AND lr.user_id != ?
              AND u.department = ?
              AND EXISTS (
                  SELECT 1
                  FROM departments d
                  WHERE d.name = u.department COLLATE NOCASE
                    AND d.head_user_id = ?
                    AND d.status = 'Active'
              )
            ORDER BY lr.created_at ASC
        `).all(
            req.session.user.id,
            req.session.user.department,
            req.session.user.id
        );

        res.json({ requests });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Failed to retrieve pending requests.'
        });
    }
});

// Department Head: Approve or reject.
router.post('/:id/department-review', (req, res) => {
    try {
        if (!req.session.user) {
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

        const requestId = Number(req.params.id);
        const { decision, remarks } = req.body;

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
                SELECT lr.*, u.department, u.role AS requester_role
                FROM leave_requests lr
                JOIN users u ON lr.user_id = u.id
                WHERE lr.id = ?
                  AND lr.status = 'Pending Department Head'
                  AND EXISTS (
                      SELECT 1
                      FROM departments d
                      WHERE d.name = u.department COLLATE NOCASE
                        AND d.head_user_id = ?
                        AND d.status = 'Active'
                  )
            `).get(requestId, user.id);

            if (!request) {
                return {
                    success: false,
                    code: 'NOT_FOUND'
                };
            }

            if (request.user_id === user.id) {
                return {
                    success: false,
                    code: 'SELF_APPROVAL'
                };
            }

            if (
                request.department.toLowerCase() !==
                String(user.department).toLowerCase()
            ) {
                return {
                    success: false,
                    code: 'WRONG_DEPARTMENT'
                };
            }

            const newStatus = decision === 'Rejected'
                ? 'Rejected'
                : 'Pending HR';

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

            db.prepare(`
                UPDATE leave_requests
                SET status = ?
                WHERE id = ?
            `).run(newStatus, requestId);

            if (decision === 'Rejected') {
                createNotification(
                    request.user_id,
                    requestId,
                    'Leave request rejected',
                    'Your leave request was rejected by the Department Head.'
                );
            } else {
                notifyHR(
                    user.id,
                    requestId,
                    'Leave request awaiting HR approval',
                    'A leave request has been approved by the Department Head and is awaiting your final review.'
                );
            }

            return {
                success: true,
                status: newStatus
            };
        });

        const result = review();

        if (!result.success) {
            if (result.code === 'NOT_FOUND') {
                return res.status(404).json({
                    message: 'Request not found or already reviewed.'
                });
            }

            if (result.code === 'SELF_APPROVAL') {
                return res.status(403).json({
                    message: 'You cannot approve your own leave request.'
                });
            }

            if (result.code === 'WRONG_DEPARTMENT') {
                return res.status(403).json({
                    message: 'You cannot review requests from another department.'
                });
            }
        }

        res.json({
            message: decision === 'Rejected'
                ? 'Leave request rejected by Department Head.'
                : 'Request approved by Department Head. Forwarded to HR.',
            status: result.status
        });

    } catch (error) {
        console.error(error);

        const status = error.message.startsWith(
            'Insufficient leave balance'
        ) ? 400 : 500;

        res.status(status).json({
            message: error.message.startsWith(
                'Insufficient leave balance'
            )
                ? error.message
                : 'Failed to process department approval.'
        });
    }
});

// HR: View pending requests.
router.get('/pending-hr', (req, res) => {
    try {
        if (!req.session.user) {
            return res.status(401).json({
                message: 'Please log in first.'
            });
        }

        if (req.session.user.role !== 'hr') {
            return res.status(403).json({
                message: 'HR access only.'
            });
        }

        const requests = db.prepare(`
            SELECT
                lr.id,
                u.full_name AS employee,
                u.department,
                u.role AS requester_role,
                lt.type_name AS leave_type,
                lr.start_date,
                lr.end_date,
                lr.total_days,
                lr.reason
            FROM leave_requests lr
            JOIN users u ON lr.user_id = u.id
            JOIN leave_types lt ON lr.leave_type_id = lt.id
            WHERE lr.status = 'Pending HR'
              AND lr.user_id != ?
            ORDER BY lr.created_at ASC
        `).all(req.session.user.id);

        res.json({ requests });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Failed to retrieve pending requests.'
        });
    }
});

// HR: Final approval or rejection.
router.post('/:id/hr-review', (req, res) => {
    try {
        if (!req.session.user) {
            return res.status(401).json({
                message: 'Please log in first.'
            });
        }

        const user = req.session.user;

        if (user.role !== 'hr') {
            return res.status(403).json({
                message: 'HR access only.'
            });
        }

        const requestId = Number(req.params.id);
        const { decision, remarks } = req.body;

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
                SELECT lr.*, u.role AS requester_role
                FROM leave_requests lr
                JOIN users u ON lr.user_id = u.id
                WHERE lr.id = ?
                  AND lr.status = 'Pending HR'
            `).get(requestId);

            if (!request) {
                return {
                    success: false,
                    code: 'NOT_FOUND'
                };
            }

            if (request.user_id === user.id) {
                return {
                    success: false,
                    code: 'SELF_APPROVAL'
                };
            }

            if (decision === 'Approved') {
                deductLeaveBalance(request);
            }

            db.prepare(`
                INSERT INTO approvals
                    (request_id, approver_id, approval_level, decision, remarks)
                VALUES (?, ?, 'HR', ?, ?)
            `).run(
                requestId,
                user.id,
                decision,
                remarks || ''
            );

            db.prepare(`
                UPDATE leave_requests
                SET status = ?
                WHERE id = ?
            `).run(decision, requestId);

            createNotification(
                request.user_id,
                requestId,
                decision === 'Approved'
                    ? 'Leave request approved'
                    : 'Leave request rejected',
                decision === 'Approved'
                    ? 'Your leave request has received final HR approval.'
                    : 'Your leave request was rejected by HR.'
            );

            return {
                success: true
            };
        });

        const result = review();

        if (!result.success) {
            return res.status(404).json({
                message: 'Request not found or already reviewed.'
            });
        }

        res.json({
            message: decision === 'Approved'
                ? 'Leave request approved by HR. Leave balance updated.'
                : 'Leave request rejected by HR.',
            status: decision
        });

    } catch (error) {
        console.error('HR review error:', error);

        const status = error.message.startsWith(
            'Insufficient leave balance'
        ) ? 400 : 500;

        res.status(status).json({
            message: error.message.startsWith(
                'Insufficient leave balance'
            )
                ? error.message
                : 'Unable to process HR approval.'
        });
    }
});

// Approved leave calendar for authenticated users.
router.get('/calendar', (req, res) => {
    try {
        if (!req.session.user) {
            return res.status(401).json({
                message: 'Please log in first.'
            });
        }

        const { start, end } = req.query;

        let sql = `
            SELECT
                lr.id,
                u.full_name,
                u.department,
                lt.type_name AS leave_type,
                lr.start_date,
                lr.end_date,
                lr.total_days
            FROM leave_requests lr
            JOIN users u ON u.id = lr.user_id
            JOIN leave_types lt ON lt.id = lr.leave_type_id
            WHERE lr.status = 'Approved'
        `;

        const params = [];

        if (start) {
            sql += ' AND lr.end_date >= ?';
            params.push(start);
        }

        if (end) {
            sql += ' AND lr.start_date <= ?';
            params.push(end);
        }

        sql += ' ORDER BY lr.start_date ASC';

        const events = db.prepare(sql).all(...params);
        res.json({ events });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Failed to load leave calendar.'
        });
    }
});

// Personal leave balance and usage report.
router.get('/report', (req, res) => {
    try {
        if (!req.session.user) {
            return res.status(401).json({
                message: 'Please log in first.'
            });
        }

        const userId = req.session.user.id;

        const leaveTypes = db.prepare(
            'SELECT id FROM leave_types'
        ).all();

        const addBalance = db.prepare(`
            INSERT OR IGNORE INTO leave_balances
                (user_id, leave_type_id, total_days, used_days)
            VALUES (
                ?,
                ?,
                COALESCE(
                    (SELECT annual_days
                     FROM leave_credit_settings
                     WHERE leave_type_id = ?),
                    15
                ),
                0
            )
        `);

        leaveTypes.forEach(type =>
            addBalance.run(userId, type.id, type.id)
        );

        // Fix existing sample records and keep future reports accurate.
        syncUsedLeaveBalances(userId);

        const balances = db.prepare(`
            SELECT
                lt.type_name AS leave_type,
                lb.total_days,
                lb.used_days,
                (lb.total_days - lb.used_days) AS remaining_days
            FROM leave_balances lb
            JOIN leave_types lt ON lt.id = lb.leave_type_id
            WHERE lb.user_id = ?
            ORDER BY lt.type_name
        `).all(userId);

        const usage = db.prepare(`
            SELECT
                lt.type_name AS leave_type,
                COUNT(lr.id) AS approved_requests,
                COALESCE(SUM(lr.total_days), 0) AS approved_days
            FROM leave_types lt
            LEFT JOIN leave_requests lr
                ON lr.leave_type_id = lt.id
                AND lr.user_id = ?
                AND lr.status = 'Approved'
            GROUP BY lt.id, lt.type_name
            ORDER BY lt.type_name
        `).all(userId);

        res.json({
            balances,
            usage,
            totals: {
                total_days: balances.reduce(
                    (sum, item) => sum + item.total_days, 0
                ),
                used_days: balances.reduce(
                    (sum, item) => sum + item.used_days, 0
                ),
                remaining_days: balances.reduce(
                    (sum, item) => sum + item.remaining_days, 0
                ),
                approved_days: usage.reduce(
                    (sum, item) => sum + item.approved_days, 0
                )
            }
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Failed to generate leave report.'
        });
    }
});

// Get the current user's notifications and unread count.
router.get('/notifications', (req, res) => {
    try {
        if (!req.session.user) {
            return res.status(401).json({
                message: 'Please log in first.'
            });
        }

        const notifications = db.prepare(`
            SELECT id, request_id, title, message, is_read, created_at
            FROM notifications
            WHERE user_id = ?
            ORDER BY created_at DESC, id DESC
        `).all(req.session.user.id);

        res.json({
            notifications,
            unread_count: notifications.filter(
                item => item.is_read === 0
            ).length
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Failed to load notifications.'
        });
    }
});

// Mark one notification as read.
router.post('/notifications/:id/read', (req, res) => {
    try {
        if (!req.session.user) {
            return res.status(401).json({
                message: 'Please log in first.'
            });
        }

        const result = db.prepare(`
            UPDATE notifications
            SET is_read = 1
            WHERE id = ? AND user_id = ?
        `).run(
            Number(req.params.id),
            req.session.user.id
        );

        if (!result.changes) {
            return res.status(404).json({
                message: 'Notification not found.'
            });
        }

        res.json({
            message: 'Notification marked as read.'
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Unable to update notification.'
        });
    }
});

// Mark all notifications as read.
router.post('/notifications/read-all', (req, res) => {
    try {
        if (!req.session.user) {
            return res.status(401).json({
                message: 'Please log in first.'
            });
        }

        db.prepare(`
            UPDATE notifications
            SET is_read = 1
            WHERE user_id = ? AND is_read = 0
        `).run(req.session.user.id);

        res.json({
            message: 'All notifications marked as read.'
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Unable to update notifications.'
        });
    }
});

// HR-only: view annual leave credit policy.
router.get('/leave-credit-settings', (req, res) => {
    if (!req.session.user) {
        return res.status(401).json({
            message: 'Please log in first.'
        });
    }

    if (req.session.user.role !== 'hr') {
        return res.status(403).json({
            message: 'HR access only.'
        });
    }

    const settings = db.prepare(`
        SELECT
            lt.id AS leave_type_id,
            lt.type_name AS leave_type,
            lcs.annual_days,
            lcs.updated_at
        FROM leave_types lt
        JOIN leave_credit_settings lcs
            ON lcs.leave_type_id = lt.id
        ORDER BY lt.id
    `).all();

    res.json({ settings });
});

// HR-only: update annual credits without resetting used leave days or history.
router.put('/leave-credit-settings', (req, res) => {
    if (!req.session.user) {
        return res.status(401).json({
            message: 'Please log in first.'
        });
    }

    if (req.session.user.role !== 'hr') {
        return res.status(403).json({
            message: 'HR access only.'
        });
    }

    const { settings } = req.body;

    if (!Array.isArray(settings) || settings.length === 0) {
        return res.status(400).json({
            message: 'Please provide leave credit settings.'
        });
    }

    const validTypes = db.prepare(
        'SELECT id, type_name FROM leave_types'
    ).all();

    const byId = new Map(validTypes.map(t => [t.id, t]));

    for (const item of settings) {
        const id = Number(item.leave_type_id);
        const days = Number(item.annual_days);

        if (
            !byId.has(id) ||
            !Number.isInteger(days) ||
            days < 0 ||
            days > 365
        ) {
            return res.status(400).json({
                message: 'Invalid leave type or annual credit. Use whole numbers from 0 to 365.'
            });
        }
    }

    const updateSetting = db.prepare(`
        INSERT INTO leave_credit_settings
            (leave_type_id, annual_days, updated_at)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(leave_type_id) DO UPDATE SET
            annual_days = excluded.annual_days,
            updated_at = CURRENT_TIMESTAMP
    `);

    const updateBalances = db.prepare(`
        UPDATE leave_balances
        SET total_days = ?
        WHERE leave_type_id = ?
    `);

    const saveAll = db.transaction(items => {
        for (const item of items) {
            const id = Number(item.leave_type_id);
            const days = Number(item.annual_days);

            updateSetting.run(id, days);
            updateBalances.run(days, id);
        }
    });

    try {
        saveAll(settings);

        res.json({
            message: 'Annual leave credits updated successfully. Existing used days and leave history were preserved.'
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Unable to save leave credit settings.'
        });
    }
});

// Company leave reports: HR can see all departments; Department Heads are scoped to their own department.
router.get('/company-report', (req, res) => {
    try {
        const user = req.session?.user;

        if (!user || !['hr', 'department_head'].includes(user.role)) {
            return res.status(403).json({
                message: 'Access denied. HR Staff or Department Head only.'
            });
        }

        const {
            start_date,
            end_date,
            department,
            employee,
            status
        } = req.query;

        let where = ['1 = 1'];
        const params = [];

        if (user?.role === 'department_head') {
            where.push('u.department = ? COLLATE NOCASE');
            params.push(user.department);

            where.push(`
                EXISTS (
                    SELECT 1
                    FROM departments d
                    WHERE d.name = u.department COLLATE NOCASE
                      AND d.head_user_id = ?
                      AND d.status = 'Active'
                )
            `);
            params.push(user.id);
        }

        if (start_date) {
            where.push('lr.end_date >= ?');
            params.push(start_date);
        }

        if (end_date) {
            where.push('lr.start_date <= ?');
            params.push(end_date);
        }

        if (department && user?.role === 'hr') {
            where.push('u.department = ? COLLATE NOCASE');
            params.push(department);
        }

        if (employee) {
            where.push('(u.full_name LIKE ? OR u.email LIKE ?)');
            params.push(`%${employee}%`, `%${employee}%`);
        }

        if (
            status &&
            ['Approved', 'Rejected', 'Pending Department Head', 'Pending HR'].includes(status)
        ) {
            where.push('lr.status = ?');
            params.push(status);
        }

        const rows = db.prepare(`
            SELECT
                lr.id AS request_id,
                u.full_name AS employee,
                u.email,
                u.department,
                lt.type_name AS leave_type,
                lr.start_date,
                lr.end_date,
                lr.total_days,
                lr.reason,
                lr.status,
                lr.created_at,
                (
                    SELECT group_concat(
                        a.approval_level || ': ' || a.decision ||
                        ' (' || COALESCE(a.remarks, '') || ')',
                        ' | '
                    )
                    FROM approvals a
                    WHERE a.request_id = lr.id
                ) AS approval_history
            FROM leave_requests lr
            JOIN users u ON u.id = lr.user_id
            JOIN leave_types lt ON lt.id = lr.leave_type_id
            WHERE ${where.join(' AND ')}
            ORDER BY lr.created_at DESC, lr.id DESC
        `).all(...params);

        const balanceWhere = user?.role === 'department_head'
            ? `
                WHERE u.department = ? COLLATE NOCASE
                  AND EXISTS (
                      SELECT 1
                      FROM departments d
                      WHERE d.name = u.department COLLATE NOCASE
                        AND d.head_user_id = ?
                        AND d.status = 'Active'
                  )
            `
            : '';

        const balanceParams = user?.role === 'department_head'
            ? [user.department, user.id]
            : [];

        const balances = db.prepare(`
            SELECT
                u.full_name AS employee,
                u.department,
                lt.type_name AS leave_type,
                lb.total_days,
                lb.used_days,
                lb.total_days - lb.used_days AS remaining_days
            FROM leave_balances lb
            JOIN users u ON u.id = lb.user_id
            JOIN leave_types lt ON lt.id = lb.leave_type_id
            ${balanceWhere}
            ORDER BY u.department, u.full_name, lt.type_name
        `).all(...balanceParams);

        const departments = user?.role === 'department_head'
            ? [{ name: user.department }]
            : db.prepare(`
                SELECT name
                FROM departments
                WHERE status = 'Active'
                ORDER BY name
            `).all();

        res.json({
            rows,
            balances,
            departments
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Unable to generate company leave report.'
        });
    }
});

router.get('/company-report.xlsx', (req, res) => {
    try {
        const user = req.session?.user;

        if (!user || !['hr', 'department_head'].includes(user.role)) {
            return res.status(403).json({ message: 'Access denied. HR Staff or Department Head only.' });
        }

        const {
            start_date,
            end_date,
            department,
            employee,
            status
        } = req.query;

        let where = ['1=1'];
        const params = [];

        if (user?.role === 'department_head') {
            where.push('u.department = ? COLLATE NOCASE');
            params.push(user.department);

            where.push(`
                EXISTS (
                    SELECT 1
                    FROM departments d
                    WHERE d.name = u.department COLLATE NOCASE
                      AND d.head_user_id = ?
                      AND d.status = 'Active'
                )
            `);
            params.push(user.id);
        }

        if (start_date) {
            where.push('lr.end_date >= ?');
            params.push(start_date);
        }

        if (end_date) {
            where.push('lr.start_date <= ?');
            params.push(end_date);
        }

        if (department && user?.role === 'hr') {
            where.push('u.department = ? COLLATE NOCASE');
            params.push(department);
        }

        if (employee) {
            where.push('(u.full_name LIKE ? OR u.email LIKE ?)');
            params.push(`%${employee}%`, `%${employee}%`);
        }

        if (
            status &&
            ['Approved', 'Rejected', 'Pending Department Head', 'Pending HR'].includes(status)
        ) {
            where.push('lr.status = ?');
            params.push(status);
        }

        const requests = db.prepare(`
            SELECT
                u.full_name,
                u.email,
                u.department,
                lt.type_name,
                lr.start_date,
                lr.end_date,
                lr.total_days,
                lr.reason,
                lr.status,
                (
                    SELECT group_concat(
                        a.approval_level || ': ' || a.decision ||
                        ' ' || COALESCE(a.remarks, ''),
                        ' | '
                    )
                    FROM approvals a
                    WHERE a.request_id = lr.id
                ) AS approval_history
            FROM leave_requests lr
            JOIN users u ON u.id = lr.user_id
            JOIN leave_types lt ON lt.id = lr.leave_type_id
            WHERE ${where.join(' AND ')}
            ORDER BY lr.created_at DESC
        `).all(...params);

        let balWhere = '';
        let balParams = [];

        if (user?.role === 'department_head') {
            balWhere = `
                WHERE u.department = ? COLLATE NOCASE
                  AND EXISTS (
                      SELECT 1
                      FROM departments d
                      WHERE d.name = u.department COLLATE NOCASE
                        AND d.head_user_id = ?
                        AND d.status = 'Active'
                  )
            `;

            balParams = [user.department, user.id];
        }

        const balances = db.prepare(`
            SELECT
                u.full_name,
                u.department,
                lt.type_name,
                lb.total_days,
                lb.used_days,
                lb.total_days - lb.used_days AS remaining_days
            FROM leave_balances lb
            JOIN users u ON u.id = lb.user_id
            JOIN leave_types lt ON lt.id = lb.leave_type_id
            ${balWhere}
            ORDER BY u.department, u.full_name, lt.type_name
        `).all(...balParams);

        const requestRows = [
            [
                'Employee',
                'Email',
                'Department',
                'Leave Type',
                'Start Date',
                'End Date',
                'Days',
                'Reason',
                'Status',
                'Approval History'
            ],
            ...requests.map(r => [
                r.full_name,
                r.email,
                r.department,
                r.type_name,
                r.start_date,
                r.end_date,
                r.total_days,
                r.reason,
                r.status,
                r.approval_history || ''
            ])
        ];

        const balanceRows = [
            [
                'Employee',
                'Department',
                'Leave Type',
                'Total Days',
                'Used Days',
                'Remaining Days'
            ],
            ...balances.map(r => [
                r.full_name,
                r.department,
                r.type_name,
                r.total_days,
                r.used_days,
                r.remaining_days
            ])
        ];

        const file = makeXlsx([
            { name: 'Leave Requests', rows: requestRows },
            { name: 'Leave Balances', rows: balanceRows }
        ]);

        res.setHeader(
            'Content-Type',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );

        res.setHeader(
            'Content-Disposition',
            'attachment; filename="company-leave-report.xlsx"'
        );

        res.send(file);

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Unable to export Excel report.'
        });
    }
});

// Read one leave request with role-aware visibility.
router.get('/:id', (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({
            message: 'Please log in first.'
        });
    }

    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({
            message: 'A valid request ID is required.'
        });
    }

    const request = db.prepare(`
        SELECT
            lr.*,
            lt.type_name AS leave_type,
            u.full_name,
            u.email,
            u.department
        FROM leave_requests lr
        JOIN leave_types lt ON lt.id = lr.leave_type_id
        JOIN users u ON u.id = lr.user_id
        WHERE lr.id = ?
    `).get(id);

    if (!request) {
        return res.status(404).json({
            message: 'Leave request not found.'
        });
    }

    const actor = req.session.user;

    if (
        actor.role === 'employee' &&
        request.user_id !== actor.id
    ) {
        return res.status(403).json({
            message: 'You cannot view another employee’s leave request.'
        });
    }

    if (
        actor.role === 'department_head' &&
        request.department.toLowerCase() !== actor.department.toLowerCase()
    ) {
        return res.status(403).json({
            message: 'This request is outside your department.'
        });
    }

    res.json({ request });
});

// Update a request only while it is still waiting for the first review.
router.put('/:id', async (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({
            message: 'Please log in first.'
        });
    }

    const id = Number(req.params.id);
    const { leave_type, start_date, end_date, reason } = req.body;
    const validation = validateLeaveForm(req.body);

    if (
        !Number.isInteger(id) ||
        id <= 0 ||
        !validation.valid
    ) {
        return res.status(400).json({
            message: validation.error || 'A valid request ID is required.'
        });
    }

    const current = db.prepare(
        'SELECT * FROM leave_requests WHERE id = ?'
    ).get(id);

    if (!current) {
        return res.status(404).json({
            message: 'Leave request not found.'
        });
    }

    if (
        current.user_id !== req.session.user.id ||
        current.status !== 'Pending Department Head'
    ) {
        return res.status(403).json({
            message: 'Only your requests awaiting Department Head review can be edited.'
        });
    }

    const type = db.prepare(`
        SELECT id
        FROM leave_types
        WHERE type_name = ?
    `).get(leave_type);

    if (!type) {
        return res.status(400).json({
            message: 'Choose a valid leave type.'
        });
    }

    try {
        const totalDays = await calculateLeaveDays(
            start_date,
            end_date
        );

        if (totalDays < 1) {
            return res.status(400).json({
                message: 'The selected dates contain no working days.'
            });
        }

        db.prepare(`
            UPDATE leave_requests
            SET leave_type_id = ?,
                start_date = ?,
                end_date = ?,
                total_days = ?,
                reason = ?
            WHERE id = ?
        `).run(
            type.id,
            start_date,
            end_date,
            totalDays,
            reason.trim(),
            id
        );

        res.json({
            message: 'Leave request updated.',
            totalDays
        });

    } catch (error) {
        res.status(error.status || 400).json({
            message: error.message
        });
    }
});

// Cancel a request only before the Department Head has reviewed it.
router.delete('/:id', (req, res) => {
    if (!req.session?.user) {
        return res.status(401).json({
            message: 'Please log in first.'
        });
    }

    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({
            message: 'A valid request ID is required.'
        });
    }

    const current = db.prepare(
        'SELECT * FROM leave_requests WHERE id = ?'
    ).get(id);

    if (!current) {
        return res.status(404).json({
            message: 'Leave request not found.'
        });
    }

    if (
        current.user_id !== req.session.user.id ||
        current.status !== 'Pending Department Head'
    ) {
        return res.status(403).json({
            message: 'Only your requests awaiting Department Head review can be cancelled.'
        });
    }

    db.transaction(() => {
        db.prepare(
            'DELETE FROM approvals WHERE request_id = ?'
        ).run(id);

        db.prepare(
            'DELETE FROM notifications WHERE request_id = ?'
        ).run(id);

        db.prepare(
            'DELETE FROM leave_requests WHERE id = ?'
        ).run(id);
    })();

    res.status(204).end();
});

export default router;