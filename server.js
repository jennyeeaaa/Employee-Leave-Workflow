
require('dotenv').config();

const express = require('express');
const session = require('express-session');

const authRoutes = require('./routes/auth');
const leaveRoutes = require('./routes/leaves');

const app = express();
const PORT = 3000;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Session configuration
app.use(session({
    secret: process.env.SESSION_SECRET || 'temporary-school-project-secret',
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        maxAge: 1000 * 60 * 60
    }
}));

// Static files
app.use(express.static('public'));

// API routes
app.use('/api/auth', authRoutes);
app.use('/api/leaves', leaveRoutes);

// Home page
app.get('/', (req, res) => {
    res.redirect('/login.html');
});

// Export app for testing
module.exports = app;

// Start server only when running directly
if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`Server is running at http://localhost:${PORT}`);
    });
}
