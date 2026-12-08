
require('dotenv').config();

const express = require('express');
const session = require('express-session');
const path = require('path');

const authRoutes = require('./routes/auth');
const leaveRoutes = require('./routes/leaves');
const employeesRoutes = require('./routes/employees');
const departmentsRoutes = require('./routes/departments');
const db = require('./database/db');

const app = express();
const PORT = process.env.PORT || 3000;

// ==========================================
// GENERAL MIDDLEWARE
// ==========================================

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ==========================================
// SESSION CONFIGURATION
// ==========================================

app.use(session({
    secret: process.env.SESSION_SECRET || 'temporary-school-project-secret',
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        maxAge: 1000 * 60 * 60
    }
}));

// ==========================================
// ADMIN PAGE AUTHENTICATION
// ==========================================

function requireAdminPage(req, res, next) {
    if (!req.session || !req.session.admin) {
        return res.redirect('/login.html');
    }

    next();
}

// Protected Admin Pages
app.get('/admin-dashboard.html', requireAdminPage, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin-dashboard.html'));
});

app.get('/admin-users.html', requireAdminPage, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin-users.html'));
});

app.get('/admin-employees.html', requireAdminPage, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin-employees.html'));
});

app.get('/admin-accounts.html', requireAdminPage, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin-accounts.html'));
});

// ==========================================
// STATIC FILES
// ==========================================

app.use(express.static(path.join(__dirname, 'public')));

// ==========================================
// SESSION-LEVEL ACCOUNT STATUS SECURITY
// ==========================================

app.use('/api', (req, res, next) => {

    // Skip regular user check for System Admin
    if (!req.session || !req.session.user) {
        return next();
    }

    try {
        const user = db.prepare(`
            SELECT status
            FROM users
            WHERE id = ?
        `).get(req.session.user.id);

        // Block inactive or unavailable accounts
        if (!user || user.status !== 'Active') {
            return req.session.destroy((error) => {
                if (error) {
                    console.error(error);
                }

                res.clearCookie('connect.sid');

                return res.status(403).json({
                    message: 'Your account is inactive or unavailable. Please contact the Administrator or HR.'
                });
            });
        }

        next();

    } catch (error) {
        console.error(error);

        return res.status(500).json({
            message: 'Unable to verify account status.'
        });
    }
});

// ==========================================
// API ROUTES
// ==========================================

app.use('/api/auth', authRoutes);
app.use('/api/leaves', leaveRoutes);
app.use('/api/employees', employeesRoutes);
app.use('/api/departments', departmentsRoutes);

// ==========================================
// HOME PAGE
// ==========================================

app.get('/', (req, res) => {
    res.redirect('/login.html');
});

// ==========================================
// EXPORT APP FOR TESTING
// ==========================================

module.exports = app;

// ==========================================
// START SERVER
// ==========================================

if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`Server is running at http://localhost:${PORT}`);
    });
}
