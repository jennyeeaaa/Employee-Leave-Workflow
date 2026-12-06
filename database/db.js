
const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, 'leave_system.db'));

db.pragma('foreign_keys = ON');

// Users table
db.exec(`
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('employee', 'department_head', 'hr')),
    department TEXT NOT NULL
);
`);

// Leave types table
db.exec(`
CREATE TABLE IF NOT EXISTS leave_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type_name TEXT NOT NULL UNIQUE
);
`);

// Leave balances table
db.exec(`
CREATE TABLE IF NOT EXISTS leave_balances (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    leave_type_id INTEGER NOT NULL,
    total_days INTEGER NOT NULL DEFAULT 15,
    used_days INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (leave_type_id) REFERENCES leave_types(id),
    UNIQUE(user_id, leave_type_id)
);
`);

// Leave requests table
db.exec(`
CREATE TABLE IF NOT EXISTS leave_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    leave_type_id INTEGER NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    total_days INTEGER NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending Department Head',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (leave_type_id) REFERENCES leave_types(id)
);
`);

// Approvals table
db.exec(`
CREATE TABLE IF NOT EXISTS approvals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL,
    approver_id INTEGER NOT NULL,
    approval_level TEXT NOT NULL,
    decision TEXT NOT NULL,
    remarks TEXT,
    approved_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (request_id) REFERENCES leave_requests(id),
    FOREIGN KEY (approver_id) REFERENCES users(id)
);
`);

// Default leave types
const insertLeaveType = db.prepare(`
    INSERT OR IGNORE INTO leave_types (type_name) VALUES (?)
`);

['Vacation Leave', 'Sick Leave', 'Emergency Leave'].forEach(type => {
    insertLeaveType.run(type);
});

console.log('Leave Management Database is ready!');

module.exports = db;
