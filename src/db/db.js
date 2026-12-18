
import Database from 'better-sqlite3';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultDbPath = path.resolve(__dirname, '../../database/leave_system.db');
fs.mkdirSync(path.dirname(defaultDbPath), { recursive: true });

const db = new Database(
    process.env.DB_PATH || defaultDbPath
);

db.pragma('foreign_keys = ON');

// ==========================================
// USERS TABLE
// ==========================================

db.exec(`
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('employee', 'department_head', 'hr')),
    department TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Active'
        CHECK(status IN ('Active', 'Inactive'))
);
`);

// Add status column to existing users table if missing
const userColumns = db.prepare(
    "PRAGMA table_info(users)"
).all();

const hasStatusColumn = userColumns.some(
    column => column.name === 'status'
);

if (!hasStatusColumn) {
    db.exec(`
        ALTER TABLE users
        ADD COLUMN status TEXT NOT NULL DEFAULT 'Active'
        CHECK(status IN ('Active', 'Inactive'))
    `);
}

// ==========================================
// EMPLOYEE-DRAWN E-SIGNATURES
// ==========================================

db.exec(`
CREATE TABLE IF NOT EXISTS user_signatures (
    user_id INTEGER PRIMARY KEY,
    signature_data TEXT NOT NULL,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
`);

// ==========================================
// EMPLOYEE MASTER LIST
// ==========================================

db.exec(`
CREATE TABLE IF NOT EXISTS employee_directory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_number TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    department TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Active'
        CHECK(status IN ('Active', 'Inactive')),
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

// Central department master and one assigned Department Head per department.
db.exec(`
CREATE TABLE IF NOT EXISTS departments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    head_user_id INTEGER UNIQUE,
    status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN ('Active', 'Inactive')),
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (head_user_id) REFERENCES users(id)
);
`);

// Preserve current department names while moving them into the master list.
db.exec(`
INSERT OR IGNORE INTO departments (name)
SELECT department FROM employee_directory WHERE trim(department) <> '';
INSERT OR IGNORE INTO departments (name)
SELECT department FROM users WHERE trim(department) <> '';
`);

// Backfill existing Department Head assignments where the department has no head.
// Reconnect existing active Department Head accounts to their matching
// department when that department does not yet have an assigned head.
db.exec(`
    UPDATE departments
    SET head_user_id = (
        SELECT u.id
        FROM users u
        WHERE u.role = 'department_head'
          AND u.status = 'Active'
          AND u.department = departments.name COLLATE NOCASE
        ORDER BY u.id ASC
        LIMIT 1
    )
    WHERE head_user_id IS NULL
      AND status = 'Active'
      AND EXISTS (
        SELECT 1
        FROM users u
        WHERE u.role = 'department_head'
          AND u.status = 'Active'
          AND u.department = departments.name COLLATE NOCASE
      );
`);

// Include existing employee accounts in Master List
db.exec(`
INSERT OR IGNORE INTO employee_directory
    (employee_number, full_name, email, department)
SELECT
    'LEGACY-' || id,
    full_name,
    email,
    department
FROM users
WHERE role = 'employee';
`);

// Legacy System Admin table is no longer used. Remove it only when empty so
// an old database with records is not silently destroyed during migration.
const adminTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='system_admins'").get();
if (adminTable) {
    const adminCount = db.prepare('SELECT COUNT(*) AS count FROM system_admins').get().count;
    if (adminCount === 0) db.exec('DROP TABLE system_admins');
}

// ==========================================
// LEAVE TYPES
// ==========================================

db.exec(`
CREATE TABLE IF NOT EXISTS leave_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type_name TEXT NOT NULL UNIQUE
);
`);

// ==========================================
// LEAVE BALANCES
// ==========================================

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

// ==========================================
// LEAVE REQUESTS
// ==========================================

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

// ==========================================
// APPROVALS
// ==========================================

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

// ==========================================
// NOTIFICATIONS
// ==========================================

db.exec(`
CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    request_id INTEGER,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (request_id) REFERENCES leave_requests(id)
);
`);

// ==========================================
// DEFAULT LEAVE TYPES
// ==========================================

const insertLeaveType = db.prepare(`
    INSERT OR IGNORE INTO leave_types (type_name)
    VALUES (?)
`);

[
    'Vacation Leave',
    'Sick Leave',
    'Emergency Leave'
].forEach(type => {
    insertLeaveType.run(type);
});

// ==========================================
// HR-MANAGED ANNUAL LEAVE CREDIT POLICY
// ==========================================

db.exec(`
CREATE TABLE IF NOT EXISTS leave_credit_settings (
    leave_type_id INTEGER PRIMARY KEY,
    annual_days INTEGER NOT NULL DEFAULT 15
        CHECK (annual_days >= 0),
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (leave_type_id) REFERENCES leave_types(id)
);
`);

const seedCreditSetting = db.prepare(`
    INSERT OR IGNORE INTO leave_credit_settings
        (leave_type_id, annual_days)
    SELECT id, 15 FROM leave_types
`);

seedCreditSetting.run();

console.log('Leave Management Database is ready!');

export default db;
