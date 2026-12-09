import express from 'express';
import session from 'express-session';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import authRoutes from './routes/auth.js';
import leaveRoutes from './routes/leaves.js';
import employeesRoutes from './routes/employees.js';
import departmentsRoutes from './routes/departments.js';
import holidaysRoutes from './routes/holidays.js';
import db from './db/db.js';
import { requestLogger } from './middleware/request-logger.js';
import { notFoundHandler, errorHandler } from './middleware/error-handler.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const app = express();

// Render free instances may restart with an empty local SQLite file. Seed fictional
// demo records on first boot so the live presentation dataset is restored automatically.
if (process.env.NODE_ENV !== 'test' && process.env.AUTO_SEED !== 'false') {
  const existingUsers = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  if (existingUsers === 0) {
    const { seedDemoData } = await import('./db/seed.js');
    await seedDemoData();
    console.log('Empty database detected; fictional CS-24 demo data was seeded.');
  }
}

if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);
app.use(requestLogger);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(session({
  name: 'leaveflow.sid',
  secret: process.env.SESSION_SECRET || (process.env.NODE_ENV === 'production' ? (() => { throw new Error('SESSION_SECRET must be configured in production.'); })() : 'local-development-only-secret-change-me'),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 60 * 60 * 1000 }
}));

// Preserve the existing frontend contract while providing one consistent JSON error key.
app.use('/api', (req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 400 && body && typeof body === 'object' && !Array.isArray(body)) {
      const message = body.error || body.message || 'Request failed.';
      return originalJson({ ...body, error: message, message });
    }
    return originalJson(body);
  };
  next();
});

function requireAdminPage(req, res, next) {
  if (!req.session?.admin) return res.redirect('/login.html');
  next();
}
app.get('/admin-dashboard.html', requireAdminPage, (req, res) => res.sendFile(path.join(projectRoot, 'public', 'admin-dashboard.html')));
app.get('/admin-users.html', requireAdminPage, (req, res) => res.sendFile(path.join(projectRoot, 'public', 'admin-users.html')));
app.get('/admin-employees.html', requireAdminPage, (req, res) => res.sendFile(path.join(projectRoot, 'public', 'admin-employees.html')));
app.get('/admin-accounts.html', requireAdminPage, (req, res) => res.sendFile(path.join(projectRoot, 'public', 'admin-accounts.html')));

app.use(express.static(path.join(projectRoot, 'public')));

// Re-check account status on every API request made by a signed-in user.
app.use('/api', (req, res, next) => {
  if (!req.session?.user) return next();
  try {
    const user = db.prepare('SELECT status FROM users WHERE id = ?').get(req.session.user.id);
    if (!user || user.status !== 'Active') {
      return req.session.destroy((error) => {
        if (error) console.error(error);
        res.clearCookie('leaveflow.sid');
        res.status(403).json({ message: 'Your account is inactive or unavailable. Please contact the Administrator or HR.' });
      });
    }
    next();
  } catch (error) {
    next(error);
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/leaves', leaveRoutes);
app.use('/api/employees', employeesRoutes);
app.use('/api/departments', departmentsRoutes);
app.use('/api/holidays', holidaysRoutes);

app.get('/architecture', (req, res) => res.sendFile(path.join(projectRoot, 'public', 'architecture.html')));
app.get('/compare', (req, res) => res.sendFile(path.join(projectRoot, 'public', 'compare.html')));
app.get('/', (req, res) => res.redirect('/login.html'));
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
