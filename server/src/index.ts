import { join } from 'node:path';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { seedDemo } from './seed.js';

const port = Number(process.env.PORT || 4000);
const db = openDb(process.env.DATABASE_PATH || join('data', 'waqf.db'));
if (process.env.SEED_DEMO !== '0' && seedDemo(db)) {
  console.log('[waqf] fictional demo seeded (demo@waqf.app / demo1234)');
}
createApp(db).listen(port, () => console.log(`[waqf] http://localhost:${port}`));
