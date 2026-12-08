
const bcrypt = require('bcryptjs');
const db = require('./database/db');

async function createAdmin() {
    try {
        const full_name = 'System Administrator';
        const email = 'admin@gmail.com';

        // Change this to your own strong password.
        const password = 'admin123';

        const existingAdmin = db.prepare(
            'SELECT id FROM system_admins WHERE email = ?'
        ).get(email);

        if (existingAdmin) {
            console.log('Admin account already exists.');
            return;
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        db.prepare(`
            INSERT INTO system_admins (full_name, email, password)
            VALUES (?, ?, ?)
        `).run(full_name, email, hashedPassword);

        console.log('Admin account created successfully!');
        console.log('Email:', email);
        console.log('Change the temporary password before using this account.');

    } catch (error) {
        console.error('Admin creation failed:', error);
    } finally {
        db.close();
    }
}

createAdmin();
