import { join } from 'node:path';
import { openDb } from './db.js';
import { seedDemo } from './seed.js';

const db = openDb(process.env.DATABASE_PATH || join('data', 'waqf.db'));
console.log(seedDemo(db) ? '[waqf] fictional demo seeded' : '[waqf] database not empty — seed skipped');
