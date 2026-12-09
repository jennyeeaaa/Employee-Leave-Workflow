import express from 'express';
import db from '../db/db.js';
const router = express.Router();

function requireAdmin(req, res, next) {
    if (!req.session?.admin) return res.status(401).json({ message: 'Admin access required.' });
    next();
}

router.get('/', requireAdmin, (req, res) => {
    const departments = db.prepare(`
        SELECT d.id, d.name, d.status, d.head_user_id,
               u.full_name AS department_head, u.email AS head_email
        FROM departments d
        LEFT JOIN users u ON u.id = d.head_user_id
        ORDER BY d.name COLLATE NOCASE
    `).all();
    res.json({ departments });
});

router.post('/', requireAdmin, (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    if (!name) return res.status(400).json({ message: 'Department name is required.' });
    try {
        const result = db.prepare('INSERT INTO departments (name) VALUES (?)').run(name);
        res.status(201).json({ message: 'Department added.', departmentId: result.lastInsertRowid });
    } catch (e) {
        if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ message: 'Department already exists.' });
        res.status(500).json({ message: 'Unable to add department.' });
    }
});

router.put('/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const status = req.body.status || 'Active';
    if (!Number.isInteger(id) || id <= 0 || !name || !['Active','Inactive'].includes(status))
        return res.status(400).json({ message: 'Provide a valid department name and status.' });
    try {
        const department = db.prepare('SELECT * FROM departments WHERE id = ?').get(id);
        if (!department) return res.status(404).json({ message: 'Department not found.' });
        db.transaction(() => {
            db.prepare('UPDATE departments SET name = ?, status = ? WHERE id = ?').run(name, status, id);
            db.prepare('UPDATE employee_directory SET department = ?, updated_at = CURRENT_TIMESTAMP WHERE department = ? COLLATE NOCASE').run(name, department.name);
            db.prepare('UPDATE users SET department = ? WHERE department = ? COLLATE NOCASE').run(name, department.name);
        })();
        res.json({ message: 'Department updated.' });
    } catch (e) {
        if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ message: 'Department name already exists.' });
        res.status(500).json({ message: 'Unable to update department.' });
    }
});

router.put('/:id/head', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const headId = req.body.head_user_id === null || req.body.head_user_id === '' ? null : Number(req.body.head_user_id);
    const department = db.prepare('SELECT * FROM departments WHERE id = ? AND status = ?').get(id, 'Active');
    if (!department) return res.status(404).json({ message: 'Active department not found.' });
    if (headId !== null) {
        const head = db.prepare("SELECT id, department FROM users WHERE id = ? AND role = 'department_head' AND status = 'Active'").get(headId);
        if (!head || head.department.toLowerCase() !== department.name.toLowerCase())
            return res.status(400).json({ message: 'Choose an active Department Head assigned to this department.' });
    }
    try {
        db.prepare('UPDATE departments SET head_user_id = ? WHERE id = ?').run(headId, id);
        res.json({ message: headId ? 'Department Head assigned.' : 'Department Head assignment cleared.' });
    } catch (e) {
        if (e.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ message: 'This Department Head is already assigned to another department.' });
        res.status(500).json({ message: 'Unable to assign Department Head.' });
    }
});


router.delete('/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'A valid department ID is required.' });
    const department = db.prepare('SELECT id, name FROM departments WHERE id = ?').get(id);
    if (!department) return res.status(404).json({ message: 'Department not found.' });
    db.prepare("UPDATE departments SET status='Inactive', head_user_id=NULL WHERE id=?").run(id);
    db.prepare("UPDATE employee_directory SET status='Inactive', updated_at=CURRENT_TIMESTAMP WHERE department=? COLLATE NOCASE").run(department.name);
    db.prepare("UPDATE users SET status='Inactive' WHERE department=? COLLATE NOCASE").run(department.name);
    res.status(204).end();
});

export default router;
