import express from 'express';
import bcrypt from 'bcryptjs';
import db from '../db/db.js';

const router = express.Router();

// Register verified employees only. Department Head and HR accounts are seeded
// or provisioned outside public self-registration.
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
                message: 'Your email is not listed as an active employee. Please contact HR.'
            });
        }

        const activeDepartment = db.prepare("SELECT id FROM departments WHERE name = ? COLLATE NOCASE AND status = 'Active'").get(employee.department);
        if (!activeDepartment) {
            return res.status(403).json({ message: 'Your department is not active in the Department Master List. Please contact HR.' });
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


// Login for the three supported roles: Employee, Department Head, and HR Staff.
router.post('/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
            return res.status(400).json({ message: 'Please enter your email and password.' });
        }

        const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.trim().toLowerCase());
        if (!user || !(await bcrypt.compare(password, user.password))) {
            return res.status(401).json({ message: 'Invalid email or password.' });
        }
        if (user.status !== 'Active') {
            return res.status(403).json({ message: 'Your account is deactivated. Please contact HR.' });
        }
        if (!['employee', 'department_head', 'hr'].includes(user.role)) {
            return res.status(403).json({ message: 'This account role is not supported.' });
        }

        req.session.regenerate((error) => {
            if (error) return res.status(500).json({ message: 'Unable to create session.' });
            req.session.user = {
                id: user.id,
                full_name: user.full_name,
                email: user.email,
                role: user.role,
                department: user.department
            };
            req.session.save((saveError) => {
                if (saveError) return res.status(500).json({ message: 'Unable to save session.' });
                res.json({ message: 'Login successful!', accountType: 'user', user: req.session.user });
            });
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Login failed.' });
    }
});

router.post('/logout', (req, res) => {
    req.session.destroy((error) => {
        if (error) return res.status(500).json({ message: 'Logout failed.' });
        res.clearCookie('leaveflow.sid');
        res.json({ message: 'Logged out successfully.' });
    });
});

router.get('/me', (req, res) => {
    if (!req.session?.user) return res.status(401).json({ message: 'Not logged in.' });
    res.json({ user: req.session.user });
});

router.get('/current-user', (req, res) => {
    if (!req.session?.user) return res.status(401).json({ message: 'Not authenticated.' });
    res.json({ user: req.session.user });
});

router.post('/change-password', async (req, res) => {
    try {
        const { current_password, new_password } = req.body;
        if (typeof current_password !== 'string' || typeof new_password !== 'string' ||
            !current_password || new_password.length < 8) {
            return res.status(400).json({ message: 'Enter your current password and a new password with at least 8 characters.' });
        }
        if (!req.session?.user) return res.status(401).json({ message: 'Please log in first.' });
        const account = db.prepare('SELECT id, password FROM users WHERE id = ?').get(req.session.user.id);
        if (!account || !(await bcrypt.compare(current_password, account.password))) {
            return res.status(400).json({ message: 'Current password is incorrect.' });
        }
        const hashed = await bcrypt.hash(new_password, 10);
        db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hashed, account.id);
        res.json({ message: 'Password changed successfully.' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Unable to change password.' });
    }
});

export default router;
