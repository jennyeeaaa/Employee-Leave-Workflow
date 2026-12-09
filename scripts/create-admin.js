import bcrypt from 'bcryptjs';
import db from '../src/db/db.js';

const fullName = process.env.ADMIN_NAME;
const email = process.env.ADMIN_EMAIL;
const password = process.env.ADMIN_PASSWORD;
if (!fullName || !email || !password || password.length < 12) {
  console.error('Set ADMIN_NAME, ADMIN_EMAIL and ADMIN_PASSWORD (at least 12 characters) before running this script.');
  process.exitCode = 1;
} else {
  const hash = await bcrypt.hash(password, 12);
  db.prepare('INSERT INTO system_admins (full_name,email,password) VALUES (?,?,?)').run(fullName.trim(), email.trim().toLowerCase(), hash);
  console.log(`System administrator created: ${email}`);
}
db.close();
