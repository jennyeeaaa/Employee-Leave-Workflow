import express from 'express';
import session from 'express-session';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import authRoutes from './routes/auth.js';
import leaveRoutes from './routes/leaves.js';
import holidaysRoutes from './routes/holidays.js';
import db from './db/db.js';
import { requestLogger } from './middleware/request-logger.js';
import { notFoundHandler, errorHandler } from './middleware/error-handler.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const app = express();

// Run the idempotent demo seed at startup. Besides seeding an empty database,
// this ensures the Human Resources Department Head is assigned even when an
// existing database already has the main demo seed marker.
if (process.env.NODE_ENV !== 'test' && process.env.AUTO_SEED !== 'false') {
  const { seedDemoData } = await import('./db/seed.js');
  const seedResult = await seedDemoData();
  console.log(seedResult.skipped
    ? 'Existing demo data verified; Human Resources Department Head is configured.'
    : 'Fictional CS-24 demo data was seeded.');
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
        res.status(403).json({ message: 'Your account is inactive or unavailable. Please contact HR.' });
      });
    }
    next();
  } catch (error) {
    next(error);
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/leaves', leaveRoutes);
app.use('/api/holidays', holidaysRoutes);

app.get('/architecture', (req, res) => res.sendFile(path.join(projectRoot, 'public', 'architecture.html')));
app.get('/compare', (req, res) => res.sendFile(path.join(projectRoot, 'public', 'compare.html')));
app.get('/', (req, res) => res.redirect('/login.html'));
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
