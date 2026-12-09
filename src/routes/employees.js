
import express from 'express';
import db from '../db/db.js';
import zlib from 'node:zlib';

const router = express.Router();

// Admin-only access
function requireAdmin(req, res, next) {
    if (!req.session || !req.session.admin) {
        return res.status(401).json({
            message: 'Admin access required.'
        });
    }

    next();
}

// Validate employee information
function validateEmployee(data) {
    const { employee_number, full_name, email, department, status } = data;

    if (
        typeof employee_number !== 'string' ||
        typeof full_name !== 'string' ||
        typeof email !== 'string' ||
        typeof department !== 'string' ||
        !employee_number.trim() ||
        !full_name.trim() ||
        !email.trim() ||
        !department.trim()
    ) {
        return 'Please complete all required fields.';
    }

    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailPattern.test(email.trim())) {
        return 'Please enter a valid email address.';
    }

    const validDepartment = db.prepare("SELECT id FROM departments WHERE name = ? COLLATE NOCASE AND status = 'Active'").get(department.trim());
    if (!validDepartment) return 'Please select an active department from the Department Management list.';

    if (status !== undefined && !['Active', 'Inactive'].includes(status)) {
        return 'Invalid employee status.';
    }

    return null;
}


// Read a standard .xlsx workbook using Node's built-in ZIP/DEFLATE support.
function unzipXlsx(buffer) {
    const entries = {};
    let eocd = -1;
    for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
        if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Invalid Excel workbook.');
    const count = buffer.readUInt16LE(eocd + 10);
    let offset = buffer.readUInt32LE(eocd + 16);
    for (let i = 0; i < count; i++) {
        if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('Invalid Excel archive.');
        const method = buffer.readUInt16LE(offset + 10);
        const compressedSize = buffer.readUInt32LE(offset + 20);
        const nameLen = buffer.readUInt16LE(offset + 28);
        const extraLen = buffer.readUInt16LE(offset + 30);
        const commentLen = buffer.readUInt16LE(offset + 32);
        const localOffset = buffer.readUInt32LE(offset + 42);
        const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLen);
        const localNameLen = buffer.readUInt16LE(localOffset + 26);
        const localExtraLen = buffer.readUInt16LE(localOffset + 28);
        const start = localOffset + 30 + localNameLen + localExtraLen;
        const packed = buffer.subarray(start, start + compressedSize);
        entries[name] = method === 8 ? zlib.inflateRawSync(packed).toString('utf8') : packed.toString('utf8');
        offset += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
}
function xmlText(value) {
    return value.replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'");
}
function parseXlsxRows(buffer) {
    const files = unzipXlsx(buffer);
    const shared = [];
    if (files['xl/sharedStrings.xml']) {
        for (const item of files['xl/sharedStrings.xml'].matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)) {
            shared.push([...item[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(x => xmlText(x[1])).join(''));
        }
    }
    const sheetPath = Object.keys(files).filter(x => /^xl\/worksheets\/sheet\d+\.xml$/.test(x)).sort()[0];
    if (!sheetPath) throw new Error('The Excel file has no worksheet.');
    const xml = files[sheetPath], rows = [];
    for (const row of xml.matchAll(/<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g)) {
        const values = [];
        for (const cell of row[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)) {
            const ref = (cell[1].match(/\br="([A-Z]+)\d+"/) || [,'A'])[1];
            let column = 0;
            for (const ch of ref) column = column * 26 + ch.charCodeAt(0) - 64;
            const type = (cell[1].match(/\bt="([^"]+)"/) || [,''])[1];
            const v = (cell[2].match(/<v>([\s\S]*?)<\/v>/) || [,''])[1];
            const inline = [...cell[2].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(x=>xmlText(x[1])).join('');
            values[column - 1] = type === 's' ? (shared[Number(v)] || '') : type === 'inlineStr' ? inline : xmlText(v);
        }
        rows.push(values);
    }
    return rows;
}

// Get all employees and account status
router.get('/', requireAdmin, (req, res) => {
    try {
        const search = typeof req.query.search === 'string'
            ? req.query.search.trim()
            : '';

        const employees = db.prepare(`
            SELECT
                e.id,
                e.employee_number,
                e.full_name,
                e.email,
                e.department,
                e.status,
                e.created_at,
                e.updated_at,
                CASE
                    WHEN EXISTS (
                        SELECT 1
                        FROM users u
                        WHERE lower(u.email) = lower(e.email)
                        AND u.role = 'employee'
                    )
                    THEN 'Has Account'
                    ELSE 'No Account'
                END AS account_status
            FROM employee_directory e
            WHERE
                e.employee_number LIKE ?
                OR e.full_name LIKE ?
                OR e.email LIKE ?
                OR e.department LIKE ?
            ORDER BY e.full_name COLLATE NOCASE ASC
        `).all(
            `%${search}%`,
            `%${search}%`,
            `%${search}%`,
            `%${search}%`
        );

        res.json({
            employees,
            total: employees.length
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Unable to retrieve employees.'
        });
    }
});

// Add employee
router.post('/', requireAdmin, (req, res) => {
    try {
        const validationError = validateEmployee(req.body);

        if (validationError) {
            return res.status(400).json({
                message: validationError
            });
        }

        const {
            employee_number,
            full_name,
            email,
            department,
            status = 'Active'
        } = req.body;

        const result = db.prepare(`
            INSERT INTO employee_directory
            (employee_number, full_name, email, department, status)
            VALUES (?, ?, ?, ?, ?)
        `).run(
            employee_number.trim(),
            full_name.trim(),
            email.trim().toLowerCase(),
            department.trim(),
            status
        );

        res.status(201).json({
            message: 'Employee added successfully.',
            employeeId: result.lastInsertRowid
        });

    } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
            return res.status(409).json({
                message: 'Employee ID or email already exists.'
            });
        }

        console.error(error);
        res.status(500).json({
            message: 'Unable to add employee.'
        });
    }
});

// Edit employee
router.put('/:id', requireAdmin, (req, res) => {
    try {
        const employeeId = Number(req.params.id);

        if (!Number.isInteger(employeeId) || employeeId <= 0) {
            return res.status(400).json({
                message: 'Invalid employee ID.'
            });
        }

        const validationError = validateEmployee(req.body);

        if (validationError) {
            return res.status(400).json({
                message: validationError
            });
        }

        const {
            employee_number,
            full_name,
            email,
            department,
            status = 'Active'
        } = req.body;

        const existingEmployee = db.prepare(`
            SELECT * FROM employee_directory WHERE id = ?
        `).get(employeeId);

        if (!existingEmployee) {
            return res.status(404).json({
                message: 'Employee not found.'
            });
        }

        const normalizedEmail = email.trim().toLowerCase();

        // Update the employee record and matching employee account together.
        const updateEmployee = db.transaction(() => {
            db.prepare(`
                UPDATE employee_directory
                SET
                    employee_number = ?,
                    full_name = ?,
                    email = ?,
                    department = ?,
                    status = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).run(
                employee_number.trim(),
                full_name.trim(),
                normalizedEmail,
                department.trim(),
                status,
                employeeId
            );

            // Keep an existing employee login account synchronized.
            db.prepare(`
                UPDATE users
                SET full_name = ?, email = ?, department = ?
                WHERE lower(email) = lower(?)
                AND role = 'employee'
            `).run(
                full_name.trim(),
                normalizedEmail,
                department.trim(),
                existingEmployee.email
            );
        });

        updateEmployee();

        res.json({
            message: 'Employee information updated successfully.'
        });

    } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
            return res.status(409).json({
                message: 'Employee ID or email already exists.'
            });
        }

        console.error(error);
        res.status(500).json({
            message: 'Unable to update employee.'
        });
    }
});


// Import an Excel employee master list (.xlsx). Required headers:
// employee_number, full_name, email, department; optional status.
router.post('/import-xlsx', requireAdmin,
    express.raw({ type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', limit: '10mb' }),
    (req, res) => {
        try {
            if (!Buffer.isBuffer(req.body) || !req.body.length)
                return res.status(400).json({ message: 'Choose an .xlsx Excel file first.' });
            const rows = parseXlsxRows(req.body);
            if (rows.length < 2) return res.status(400).json({ message: 'The Excel sheet has no employee rows.' });
            const headers = rows[0].map(x => String(x || '').trim().toLowerCase().replace(/[^\w]+/g, '_'));
            const aliases = {
                employee_number: ['employee_number','employee_id','employee_no','id_number'],
                full_name: ['full_name','employee_name','name'],
                email: ['email','email_address'],
                department: ['department','department_name'],
                status: ['status','employment_status']
            };
            const columns = {};
            for (const [key, names] of Object.entries(aliases)) columns[key] = headers.findIndex(h => names.includes(h));
            const missing = ['employee_number','full_name','email','department'].filter(k => columns[k] < 0);
            if (missing.length) return res.status(400).json({ message: 'Missing Excel column(s): ' + missing.join(', ') });
            const insert = db.prepare(`INSERT INTO employee_directory
                (employee_number, full_name, email, department, status)
                VALUES (?, ?, ?, ?, ?)`);
            let imported = 0, skipped = 0;
            const errors = [];
            const importRows = db.transaction(() => {
                rows.slice(1).forEach((row, index) => {
                    const value = key => columns[key] < 0 ? '' : String(row[columns[key]] ?? '').trim();
                    const employeeNumber=value('employee_number'), fullName=value('full_name'),
                        email=value('email').toLowerCase(), department=value('department'),
                        status=value('status') || 'Active';
                    if (!employeeNumber && !fullName && !email && !department) return;
                    if (!employeeNumber || !fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
                        !department || !['Active','Inactive'].includes(status) ||
                        !db.prepare("SELECT id FROM departments WHERE name = ? COLLATE NOCASE AND status = 'Active'").get(department)) {
                        skipped++; if (errors.length < 10) errors.push(`Row ${index+2}: invalid or unknown employee data/department.`);
                        return;
                    }
                    try { insert.run(employeeNumber,fullName,email,department,status); imported++; }
                    catch (e) { if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') { skipped++; if(errors.length<10)errors.push(`Row ${index+2}: employee number or email already exists.`); } else throw e; }
                });
            });
            importRows();
            res.json({ message: `Imported ${imported} employee(s); skipped ${skipped} row(s).`, imported, skipped, errors });
        } catch (error) {
            console.error(error);
            res.status(400).json({ message: error.message || 'Unable to read the Excel file.' });
        }
    });


router.get('/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'A valid employee ID is required.' });
    const employee = db.prepare('SELECT * FROM employee_directory WHERE id=?').get(id);
    if (!employee) return res.status(404).json({ message: 'Employee record not found.' });
    res.json({ employee });
});

router.delete('/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'A valid employee ID is required.' });
    const employee = db.prepare('SELECT * FROM employee_directory WHERE id=?').get(id);
    if (!employee) return res.status(404).json({ message: 'Employee record not found.' });
    db.prepare("UPDATE employee_directory SET status='Inactive', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(id);
    db.prepare("UPDATE users SET status='Inactive' WHERE email=? COLLATE NOCASE").run(employee.email);
    res.status(204).end();
});

export default router;
