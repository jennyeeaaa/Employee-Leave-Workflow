
import bcrypt from 'bcryptjs';
import db from './db.js';

export async function seedDemoData() {
    const password = process.env.SEED_DEMO_PASSWORD || 'DemoPass123!';
    const passwordHash = await bcrypt.hash(password, 10);

    return db.transaction(() => {
        db.exec(`
            CREATE TABLE IF NOT EXISTS seed_runs (
                name TEXT PRIMARY KEY,
                completed_at TEXT DEFAULT CURRENT_TIMESTAMP
            )
        `);

        // Synchronize demo users' used leave credits with approved requests.
        const syncDemoBalances = () => {
            db.prepare(`
                UPDATE leave_balances
                SET used_days = COALESCE((
                    SELECT SUM(lr.total_days)
                    FROM leave_requests lr
                    WHERE lr.user_id = leave_balances.user_id
                      AND lr.leave_type_id = leave_balances.leave_type_id
                      AND lr.status = 'Approved'
                ), 0)
                WHERE user_id IN (
                    SELECT id FROM users
                    WHERE email LIKE '%@example.test'
                )
            `).run();
        };

        // Ensure Human Resources always has its own Department Head, even when
        // the main demo seed was already completed on an earlier deployment.
        db.prepare("INSERT OR IGNORE INTO departments (name) VALUES ('Human Resources')").run();
        db.prepare(`
            INSERT OR IGNORE INTO users
                (full_name, email, password, role, department, status)
            VALUES (?, ?, ?, 'department_head', 'Human Resources', 'Active')
        `).run('Demo HR Department Head', 'hrhead@example.test', passwordHash);

        const hrHead = db.prepare(`
            SELECT id, role, department
            FROM users
            WHERE email = 'hrhead@example.test' COLLATE NOCASE
        `).get();
        if (!hrHead || hrHead.role !== 'department_head' || hrHead.department.toLowerCase() !== 'human resources') {
            throw new Error('The hrhead@example.test account exists but is not configured as the Human Resources Department Head.');
        }

        const hrDepartment = db.prepare("SELECT id, head_user_id FROM departments WHERE name = 'Human Resources' COLLATE NOCASE").get();
        if (hrDepartment.head_user_id === null) {
            db.prepare('UPDATE departments SET head_user_id = ? WHERE id = ? AND head_user_id IS NULL').run(hrHead.id, hrDepartment.id);
        } else if (hrDepartment.head_user_id !== hrHead.id) {
            throw new Error('Human Resources already has a different Department Head assigned. Review the department assignment before seeding.');
        }

        // Also fix existing demo data without creating duplicate records.
        if (db.prepare("SELECT name FROM seed_runs WHERE name = 'cs24-demo-v1'").get()) {
            const leaveTypes = db.prepare('SELECT id FROM leave_types').all();
            const addBalance = db.prepare(`
                INSERT OR IGNORE INTO leave_balances (user_id, leave_type_id, total_days, used_days)
                VALUES (?, ?, 15, 0)
            `);
            leaveTypes.forEach(type => addBalance.run(hrHead.id, type.id));
            syncDemoBalances();
            return { skipped: true, balancesUpdated: true, hrDepartmentHeadEnsured: true };
        }

        const departmentNames = Array.from(
            { length: 20 },
            (_, i) => `Demo Department ${String(i + 1).padStart(2, '0')}`
        );

        const addDepartment = db.prepare(`
            INSERT OR IGNORE INTO departments (name)
            VALUES (?)
        `);

        [...departmentNames, 'Human Resources'].forEach(name => {
            addDepartment.run(name);
        });

        const addUser = db.prepare(`
            INSERT OR IGNORE INTO users
                (full_name, email, password, role, department, status)
            VALUES (?, ?, ?, ?, ?, 'Active')
        `);

        for (let i = 1; i <= 20; i++) {
            const n = String(i).padStart(2, '0');

            addUser.run(
                `Demo Employee ${n}`,
                `employee${n}@example.test`,
                passwordHash,
                'employee',
                departmentNames[i - 1]
            );

            addUser.run(
                `Demo Department Head ${n}`,
                `head${n}@example.test`,
                passwordHash,
                'department_head',
                departmentNames[i - 1]
            );

            addUser.run(
                `Demo HR Staff ${n}`,
                `hr${n}@example.test`,
                passwordHash,
                'hr',
                'Human Resources'
            );
        }

        const userByEmail = new Map(
            db.prepare(`
                SELECT id, email, role, department
                FROM users
                WHERE email LIKE ?
            `).all('%@example.test').map(user => [user.email, user])
        );

        const updateHead = db.prepare(`
            UPDATE departments
            SET head_user_id = ?
            WHERE name = ?
        `);

        const addDirectory = db.prepare(`
            INSERT OR IGNORE INTO employee_directory
                (employee_number, full_name, email, department, status)
            VALUES (?, ?, ?, ?, 'Active')
        `);

        for (let i = 1; i <= 20; i++) {
            const n = String(i).padStart(2, '0');

            const head = userByEmail.get(`head${n}@example.test`);
            const employee = userByEmail.get(`employee${n}@example.test`);

            if (head) {
                updateHead.run(head.id, departmentNames[i - 1]);
            }

            if (employee) {
                addDirectory.run(
                    `DEMO-${n}`,
                    `Demo Employee ${n}`,
                    `employee${n}@example.test`,
                    departmentNames[i - 1]
                );
            }
        }

        const leaveTypes = db.prepare(`
            SELECT id, type_name FROM leave_types
        `).all();

        const addBalance = db.prepare(`
            INSERT OR IGNORE INTO leave_balances
                (user_id, leave_type_id, total_days, used_days)
            VALUES (?, ?, 15, 0)
        `);

        const users = [...userByEmail.values()];

        for (const user of users) {
            for (const leaveType of leaveTypes) {
                addBalance.run(user.id, leaveType.id);
            }
        }

        const addRequest = db.prepare(`
            INSERT INTO leave_requests
                (user_id, leave_type_id, start_date, end_date,
                 total_days, reason, status)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `);

        const addApproval = db.prepare(`
            INSERT INTO approvals
                (request_id, approver_id, approval_level,
                 decision, remarks)
            VALUES (?, ?, ?, ?, ?)
        `);

        const addNotification = db.prepare(`
            INSERT INTO notifications
                (user_id, request_id, title, message)
            VALUES (?, ?, ?, ?)
        `);

        const employees = users
            .filter(user => user.role === 'employee')
            .sort((a, b) => a.email.localeCompare(b.email));

        const heads = users
            .filter(user => user.role === 'department_head')
            .sort((a, b) => a.email.localeCompare(b.email));

        const hr = users
            .filter(user => user.role === 'hr')
            .sort((a, b) => a.email.localeCompare(b.email));

        for (let i = 0; i < 20; i++) {
            const date = new Date(
                Date.UTC(2026, 0, i + 1)
            ).toISOString().slice(0, 10);

            const status = i < 10
                ? 'Approved'
                : i < 15
                    ? 'Pending HR'
                    : 'Pending Department Head';

            const request = addRequest.run(
                employees[i].id,
                leaveTypes[i % leaveTypes.length].id,
                date,
                date,
                1,
                'Demo seed record; fictional data only.',
                status
            );

            if (i < 15) {
                addApproval.run(
                    request.lastInsertRowid,
                    heads[i].id,
                    'Department Head',
                    'Approved',
                    'Demo approval record.'
                );
            }

            if (i < 10) {
                addApproval.run(
                    request.lastInsertRowid,
                    hr[i].id,
                    'HR',
                    'Approved',
                    'Demo final approval record.'
                );
            }

            addNotification.run(
                employees[i].id,
                request.lastInsertRowid,
                'Demo workflow notification',
                `Sample request status: ${status}.`
            );
        }

        // Update used credits based on all approved demo requests.
        syncDemoBalances();

        db.prepare(`
            INSERT INTO seed_runs (name)
            VALUES ('cs24-demo-v1')
        `).run();

        return {
            skipped: false,
            users: users.length,
            requests: 20
        };
    })();
}
