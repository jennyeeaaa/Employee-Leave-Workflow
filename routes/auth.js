
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../database/db');

const router = express.Router();


// ==========================================
// REGISTER - VERIFIED EMPLOYEES ONLY
// ==========================================

router.post('/register', async (req, res) => {
    try {
        const { full_name, email, password, role } = req.body;

        if (
            typeof full_name !== 'string' ||
            typeof email !== 'string' ||
            typeof password !== 'string' ||
            !full_name.trim() ||
            !email.trim() ||
            !password
        ) {
            return res.status(400).json({
                message: 'Please complete all required fields.'
            });
        }

        if (role !== 'employee') {
            return res.status(403).json({
                message: 'Only employee accounts can register publicly.'
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                message: 'Password must be at least 8 characters.'
            });
        }

        const normalizedEmail = email.trim().toLowerCase();

        // Check Employee Master List
        const employee = db.prepare(`
            SELECT *
            FROM employee_directory
            WHERE email = ? COLLATE NOCASE
            AND status = 'Active'
        `).get(normalizedEmail);

        if (!employee) {
            return res.status(403).json({
                message: 'Your email is not listed as an active employee. Please contact the Administrator or HR.'
            });
        }

        const activeDepartment = db.prepare("SELECT id FROM departments WHERE name = ? COLLATE NOCASE AND status = 'Active'").get(employee.department);
        if (!activeDepartment) {
            return res.status(403).json({ message: 'Your department is not active in the Department Master List. Please contact the Administrator or HR.' });
        }

        // Verify employee name
        const submittedName = full_name.trim()
            .replace(/\s+/g, ' ')
            .toLowerCase();

        const officialName = employee.full_name.trim()
            .replace(/\s+/g, ' ')
            .toLowerCase();

        if (submittedName !== officialName) {
            return res.status(403).json({
                message: 'Your name does not match the Employee Master List.'
            });
        }

        // Check existing account
        const existingUser = db.prepare(
            'SELECT id FROM users WHERE email = ?'
        ).get(normalizedEmail);

        if (existingUser) {
            return res.status(409).json({
                message: 'Email is already registered.'
            });
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        // Create employee account using official information
        const result = db.prepare(`
            INSERT INTO users (full_name, email, password, role, department)
            VALUES (?, ?, ?, ?, ?)
        `).run(
            employee.full_name,
            employee.email.trim().toLowerCase(),
            hashedPassword,
            'employee',
            employee.department
        );

        res.status(201).json({
            message: 'Employee account created successfully!',
            userId: result.lastInsertRowid
        });

    } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
            return res.status(409).json({
                message: 'Email is already registered.'
            });
        }

        console.error(error);

        res.status(500).json({
            message: 'Registration failed.'
        });
    }
});


// ==========================================
// UNIFIED LOGIN - ADMIN AND REGULAR USERS
// ==========================================

router.post('/login', async (req, res) => {
    try {
        const { email, password } = req.body;

        if (
            typeof email !== 'string' ||
            typeof password !== 'string' ||
            !email.trim() ||
            !password
        ) {
            return res.status(400).json({
                message: 'Please enter your email and password.'
            });
        }

        const normalizedEmail = email.trim().toLowerCase();

        // Check Admin account first
        const admin = db.prepare(
            'SELECT * FROM system_admins WHERE email = ?'
        ).get(normalizedEmail);

        if (admin && await bcrypt.compare(password, admin.password)) {
            return req.session.regenerate((error) => {
                if (error) {
                    console.error(error);
                    return res.status(500).json({
                        message: 'Unable to create session.'
                    });
                }

                req.session.admin = {
                    id: admin.id,
                    full_name: admin.full_name,
                    email: admin.email
                };

                req.session.save((saveError) => {
                    if (saveError) {
                        console.error(saveError);
                        return res.status(500).json({
                            message: 'Unable to save session.'
                        });
                    }

                    res.json({
                        message: 'Admin login successful!',
                        accountType: 'admin',
                        admin: req.session.admin
                    });
                });
            });
        }

        // Check regular user account
        const user = db.prepare(
            'SELECT * FROM users WHERE email = ?'
        ).get(normalizedEmail);

        if (!user || !(await bcrypt.compare(password, user.password))) {
            return res.status(401).json({
                message: 'Invalid email or password.'
            });
        }

        // Block deactivated accounts
        if (user.status === 'Inactive') {
            return res.status(403).json({
                message: 'Your account is deactivated. Please contact the Administrator or HR.'
            });
        }

        req.session.regenerate((error) => {
            if (error) {
                console.error(error);
                return res.status(500).json({
                    message: 'Unable to create session.'
                });
            }

            req.session.user = {
                id: user.id,
                full_name: user.full_name,
                email: user.email,
                role: user.role,
                department: user.department
            };

            req.session.save((saveError) => {
                if (saveError) {
                    console.error(saveError);
                    return res.status(500).json({
                        message: 'Unable to save session.'
                    });
                }

                res.json({
                    message: 'Login successful!',
                    accountType: 'user',
                    user: req.session.user
                });
            });
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Login failed.'
        });
    }
});


// ==========================================
// REGULAR USER LOGOUT
// ==========================================

router.post('/logout', (req, res) => {
    req.session.destroy((error) => {
        if (error) {
            return res.status(500).json({
                message: 'Logout failed.'
            });
        }

        res.clearCookie('connect.sid');

        res.json({
            message: 'Logged out successfully.'
        });
    });
});


// ==========================================
// CHECK LOGGED-IN REGULAR USER
// ==========================================

router.get('/me', (req, res) => {
    if (!req.session || !req.session.user) {
        return res.status(401).json({
            message: 'Not logged in.'
        });
    }

    res.json({
        user: req.session.user
    });
});


// ==========================================
// GET CURRENT REGULAR USER
// ==========================================

router.get('/current-user', (req, res) => {
    if (!req.session || !req.session.user) {
        return res.status(401).json({
            message: 'Not authenticated'
        });
    }

    res.json({
        user: req.session.user
    });
});


// ==========================================
// SEPARATE ADMIN LOGIN
// ==========================================

router.post('/admin-login', async (req, res) => {
    try {
        const { email, password } = req.body;

        if (
            typeof email !== 'string' ||
            typeof password !== 'string' ||
            !email.trim() ||
            !password
        ) {
            return res.status(400).json({
                message: 'Please enter your email and password.'
            });
        }

        const admin = db.prepare(
            'SELECT * FROM system_admins WHERE email = ?'
        ).get(email.trim().toLowerCase());

        if (!admin || !(await bcrypt.compare(password, admin.password))) {
            return res.status(401).json({
                message: 'Invalid admin email or password.'
            });
        }

        req.session.regenerate((error) => {
            if (error) {
                console.error(error);
                return res.status(500).json({
                    message: 'Unable to create admin session.'
                });
            }

            req.session.admin = {
                id: admin.id,
                full_name: admin.full_name,
                email: admin.email
            };

            req.session.save((saveError) => {
                if (saveError) {
                    console.error(saveError);
                    return res.status(500).json({
                        message: 'Unable to save session.'
                    });
                }

                res.json({
                    message: 'Admin login successful!'
                });
            });
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Admin login failed.'
        });
    }
});


// ==========================================
// ADMIN AUTHENTICATION MIDDLEWARE
// ==========================================

function requireAdmin(req, res, next) {
    if (!req.session || !req.session.admin) {
        return res.status(401).json({
            message: 'Admin access required.'
        });
    }

    next();
}


// ==========================================
// CHECK CURRENT ADMIN SESSION
// ==========================================

router.get('/admin-me', requireAdmin, (req, res) => {
    res.json({
        admin: req.session.admin
    });
});


// ==========================================
// ADMIN LOGOUT
// ==========================================

router.post('/admin-logout', requireAdmin, (req, res) => {
    req.session.destroy((error) => {
        if (error) {
            return res.status(500).json({
                message: 'Logout failed.'
            });
        }

        res.clearCookie('connect.sid');

        res.json({
            message: 'Admin logged out successfully.'
        });
    });
});


// ==========================================
// ADMIN CREATES DEPARTMENT HEAD OR HR STAFF
// ==========================================

router.post('/admin-create-user', requireAdmin, async (req, res) => {
    try {
        const { full_name, email, password, department, role } = req.body;

        if (
            typeof full_name !== 'string' ||
            typeof email !== 'string' ||
            typeof password !== 'string' ||
            typeof department !== 'string' ||
            !full_name.trim() ||
            !email.trim() ||
            !password ||
            !department.trim()
        ) {
            return res.status(400).json({
                message: 'Please complete all fields.'
            });
        }

        if (!['department_head', 'hr'].includes(role)) {
            return res.status(400).json({
                message: 'Only Department Head or HR Staff accounts can be created here.'
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                message: 'Password must be at least 8 characters.'
            });
        }

        const validDepartment = db.prepare("SELECT id, head_user_id FROM departments WHERE name = ? COLLATE NOCASE AND status = 'Active'").get(department.trim());
        if (!validDepartment) {
            return res.status(400).json({ message: 'Please select an active department.' });
        }
        if (role === 'department_head' && validDepartment.head_user_id) {
            return res.status(409).json({ message: 'This department already has an assigned Department Head. Reassign or deactivate the current assignment first.' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        const createAccount = db.transaction(() => {
            const result = db.prepare(`
                INSERT INTO users (full_name, email, password, role, department)
                VALUES (?, ?, ?, ?, ?)
            `).run(
                full_name.trim(),
                email.trim().toLowerCase(),
                hashedPassword,
                role,
                department.trim()
            );

            if (role === 'department_head') {
                const assigned = db.prepare(`
                    UPDATE departments
                    SET head_user_id = ?
                    WHERE id = ? AND head_user_id IS NULL AND status = 'Active'
                `).run(result.lastInsertRowid, validDepartment.id);

                if (assigned.changes !== 1) {
                    const error = new Error('This department already has an assigned Department Head. Choose another department or update its current assignment.');
                    error.code = 'DEPARTMENT_HEAD_ALREADY_ASSIGNED';
                    throw error;
                }
            }
            return result.lastInsertRowid;
        });

        const userId = createAccount();

        res.status(201).json({
            message: 'User account created successfully.',
            userId
        });

    } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
            return res.status(409).json({
                message: 'Email is already registered or this Department Head is already assigned.'
            });
        }
        if (error.code === 'DEPARTMENT_HEAD_ALREADY_ASSIGNED') {
            return res.status(409).json({ message: error.message });
        }

        console.error(error);

        res.status(500).json({
            message: 'Unable to create user account.'
        });
    }
});


// ==========================================
// ADMIN - VIEW AND SEARCH USER ACCOUNTS
// ==========================================

router.get('/admin-users', requireAdmin, (req, res) => {
    try {
        const search = typeof req.query.search === 'string'
            ? req.query.search.trim()
            : '';

        const accounts = db.prepare(`
            SELECT
                id,
                full_name,
                email,
                role,
                department,
                status
            FROM users
            WHERE
                full_name LIKE ?
                OR email LIKE ?
                OR department LIKE ?
            ORDER BY full_name ASC
        `).all(
            `%${search}%`,
            `%${search}%`,
            `%${search}%`
        );

        res.json({
            accounts,
            total: accounts.length
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Unable to retrieve user accounts.'
        });
    }
});



// ==========================================
// ADMIN - EDIT USER ACCOUNT DETAILS
// ==========================================

router.patch('/admin-users/:id', requireAdmin, (req, res) => {
    try {
        const userId = Number(req.params.id);
        const { full_name, email, department } = req.body;

        if (!Number.isInteger(userId) || userId <= 0) {
            return res.status(400).json({ message: 'Invalid user ID.' });
        }
        if (typeof full_name !== 'string' || !full_name.trim() ||
            typeof email !== 'string' || !email.trim() ||
            typeof department !== 'string' || !department.trim()) {
            return res.status(400).json({ message: 'Please complete all fields.' });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const existing = db.prepare(`
            SELECT id, role, department, status
            FROM users
            WHERE id = ?
        `).get(userId);

        if (!existing) {
            return res.status(404).json({ message: 'User account not found.' });
        }

        const duplicate = db.prepare(`
            SELECT id FROM users
            WHERE email = ? COLLATE NOCASE AND id <> ?
        `).get(normalizedEmail, userId);
        if (duplicate) {
            return res.status(409).json({ message: 'That email address is already used by another account.' });
        }

        const validDepartment = db.prepare(`
            SELECT id, name, head_user_id, status
            FROM departments
            WHERE name = ? COLLATE NOCASE
        `).get(department.trim());
        const keepingInactiveDepartment = validDepartment &&
            validDepartment.status === 'Inactive' &&
            existing.department.toLowerCase() === department.trim().toLowerCase();
        if (!validDepartment || (validDepartment.status !== 'Active' && !keepingInactiveDepartment)) {
            return res.status(400).json({ message: 'Please select an active department.' });
        }

        if (existing.role === 'department_head' &&
            validDepartment.head_user_id &&
            Number(validDepartment.head_user_id) !== userId) {
            return res.status(409).json({ message: 'That department already has an assigned Department Head.' });
        }

        db.transaction(() => {
            if (existing.role === 'department_head' && existing.department.toLowerCase() !== department.trim().toLowerCase()) {
                db.prepare('UPDATE departments SET head_user_id = NULL WHERE head_user_id = ?').run(userId);
            }

            db.prepare(`
                UPDATE users
                SET full_name = ?, email = ?, department = ?
                WHERE id = ?
            `).run(full_name.trim().replace(/\s+/g, ' '), normalizedEmail, department.trim(), userId);

            if (existing.role === 'department_head' && existing.status === 'Active' && validDepartment.status === 'Active') {
                db.prepare(`
                    UPDATE departments
                    SET head_user_id = ?
                    WHERE id = ? AND status = 'Active'
                `).run(userId, validDepartment.id);
            }
        })();

        res.json({ message: 'Account details updated successfully.', userId });
    } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
            return res.status(409).json({ message: 'That email address is already used by another account.' });
        }
        console.error(error);
        res.status(500).json({ message: 'Unable to update account details.' });
    }
});

// ==========================================
// ADMIN - DEACTIVATE OR REACTIVATE ACCOUNT
// ==========================================

router.patch('/admin-users/:id/status', requireAdmin, (req, res) => {
    try {
        const userId = Number(req.params.id);
        const { status } = req.body;

        if (!Number.isInteger(userId) || userId <= 0) {
            return res.status(400).json({
                message: 'Invalid user ID.'
            });
        }

        if (!['Active', 'Inactive'].includes(status)) {
            return res.status(400).json({
                message: 'Status must be Active or Inactive.'
            });
        }

        const account = db.prepare(
            'SELECT id FROM users WHERE id = ?'
        ).get(userId);

        if (!account) {
            return res.status(404).json({
                message: 'User account not found.'
            });
        }

        db.transaction(() => {
            db.prepare(`
                UPDATE users
                SET status = ?
                WHERE id = ?
            `).run(status, userId);

            if (status === 'Inactive') {
                db.prepare(`
                    UPDATE departments
                    SET head_user_id = NULL
                    WHERE head_user_id = ?
                `).run(userId);
            }
        })();

        res.json({
            message: `Account ${status === 'Active' ? 'reactivated' : 'deactivated'} successfully.`,
            userId,
            status
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            message: 'Unable to update account status.'
        });
    }
});


// System Admin resets a regular user's password.
router.post('/admin-users/:id/reset-password', requireAdmin, async (req, res) => {
    try {
        const userId = Number(req.params.id);
        const { new_password } = req.body;

        if (!Number.isInteger(userId) || userId <= 0) {
            return res.status(400).json({ message: 'Invalid user ID.' });
        }
        if (typeof new_password !== 'string' || new_password.length < 8) {
            return res.status(400).json({ message: 'Temporary password must be at least 8 characters.' });
        }

        const account = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
        if (!account) {
            return res.status(404).json({ message: 'User account not found.' });
        }

        const hashedPassword = await bcrypt.hash(new_password, 10);
        db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hashedPassword, userId);

        return res.json({ message: 'User password reset successfully.' });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ message: 'Unable to reset user password.' });
    }
});


// Change password for any signed-in account, including System Admin.
router.post('/change-password', async (req, res) => {
    try {
        const { current_password, new_password } = req.body;
        if (typeof current_password !== 'string' || typeof new_password !== 'string' ||
            !current_password || new_password.length < 8) {
            return res.status(400).json({ message: 'Enter your current password and a new password with at least 8 characters.' });
        }
        const isAdmin = Boolean(req.session?.admin);
        const sessionAccount = isAdmin ? req.session.admin : req.session?.user;
        if (!sessionAccount) return res.status(401).json({ message: 'Please log in first.' });
        const table = isAdmin ? 'system_admins' : 'users';
        const account = db.prepare(`SELECT id, password FROM ${table} WHERE id = ?`).get(sessionAccount.id);
        if (!account || !(await bcrypt.compare(current_password, account.password))) {
            return res.status(400).json({ message: 'Current password is incorrect.' });
        }
        const hashed = await bcrypt.hash(new_password, 10);
        db.prepare(`UPDATE ${table} SET password = ? WHERE id = ?`).run(hashed, account.id);
        res.json({ message: 'Password changed successfully.' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Unable to change password.' });
    }
});

module.exports = router;
