
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../database/db');

const router = express.Router();

// Register
router.post('/register', async (req, res) => {
    try {
        const { full_name, email, password, role, department } = req.body;

        if (!full_name || !email || !password || !role || !department) {
            return res.status(400).json({
                message: 'Please complete all fields.'
            });
        }

        if (!['employee', 'department_head', 'hr'].includes(role)) {
            return res.status(400).json({
                message: 'Invalid role.'
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                message: 'Password must be at least 8 characters.'
            });
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        const result = db.prepare(`
            INSERT INTO users (full_name, email, password, role, department)
            VALUES (?, ?, ?, ?, ?)
        `).run(full_name, email.toLowerCase(), hashedPassword, role, department);

        res.status(201).json({
            message: 'Account created successfully!',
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

// Login
router.post('/login', async (req, res) => {
    try {
        const { email, password } = req.body;

        const user = db.prepare(
            'SELECT * FROM users WHERE email = ?'
        ).get(email?.toLowerCase());

        if (!user || !(await bcrypt.compare(password, user.password))) {
            return res.status(401).json({
                message: 'Invalid email or password.'
            });
        }

        req.session.user = {
            id: user.id,
            full_name: user.full_name,
            email: user.email,
            role: user.role,
            department: user.department
        };

        res.json({
            message: 'Login successful!',
            user: req.session.user
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Login failed.'
        });
    }
});

// Logout
router.post('/logout', (req, res) => {
    req.session.destroy(() => {
        res.json({ message: 'Logged out successfully.' });
    });
});

// Check logged-in user
router.get('/me', (req, res) => {
    if (!req.session.user) {
        return res.status(401).json({
            message: 'Not logged in.'
        });
    }

    res.json({
        user: req.session.user
    });
});

module.exports = router;
