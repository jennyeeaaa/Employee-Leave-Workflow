import db from '../src/db/db.js';
import { seedDemoData } from '../src/db/seed.js';

try {
  const result = await seedDemoData();
  console.log(result.skipped ? 'Demo seed already exists; no duplicate records were created.' : 'Demo seed completed.');
  console.log('Demo login accounts: employee01@example.test, head01@example.test, hr01@example.test');
  console.log(`Demo password: ${process.env.SEED_DEMO_PASSWORD || 'DemoPass123!'}`);
} finally {
  db.close();
}
