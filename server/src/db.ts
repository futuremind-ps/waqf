import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Db = DatabaseSync;

const MIGRATIONS: string[] = [`
CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
 password_hash TEXT NOT NULL, slug TEXT UNIQUE NOT NULL, city TEXT DEFAULT '',
 currency TEXT DEFAULT 'ILS', small_threshold_minor INTEGER DEFAULT 50000,
 medium_threshold_minor INTEGER DEFAULT 500000,
 zakat_eligible_json TEXT DEFAULT '["poor","needy","debtors","stranded","orphans","widows","medical_aid","education"]',
 donor_display TEXT DEFAULT 'initials', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE projects (id INTEGER PRIMARY KEY, fund_id INTEGER NOT NULL REFERENCES users(id),
 name TEXT NOT NULL, name_norm TEXT DEFAULT '', description TEXT DEFAULT '',
 goal_minor INTEGER DEFAULT 0, category_restriction TEXT DEFAULT 'any',
 beneficiary_category TEXT DEFAULT 'general_community',
 start_date TEXT DEFAULT '', end_date TEXT DEFAULT '', status TEXT DEFAULT 'active',
 created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE donations (id INTEGER PRIMARY KEY, fund_id INTEGER NOT NULL REFERENCES users(id),
 donor_name TEXT DEFAULT '', donor_name_norm TEXT DEFAULT '', donor_phone TEXT DEFAULT '',
 phone_norm TEXT DEFAULT '', category TEXT NOT NULL, amount_minor INTEGER NOT NULL,
 method TEXT DEFAULT 'cash', date TEXT NOT NULL, anonymous INTEGER DEFAULT 0,
 is_principal INTEGER DEFAULT 0, receipt_code TEXT UNIQUE NOT NULL, notes TEXT DEFAULT '',
 pledge_id INTEGER, voided INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE allocations (id INTEGER PRIMARY KEY, fund_id INTEGER NOT NULL,
 donation_id INTEGER NOT NULL REFERENCES donations(id),
 project_id INTEGER NOT NULL REFERENCES projects(id), amount_minor INTEGER NOT NULL);
CREATE TABLE pledges (id INTEGER PRIMARY KEY, fund_id INTEGER NOT NULL REFERENCES users(id),
 donor_name TEXT DEFAULT '', donor_phone TEXT DEFAULT '', phone_norm TEXT DEFAULT '',
 category TEXT DEFAULT 'sadaqah', amount_minor INTEGER NOT NULL,
 frequency TEXT DEFAULT 'monthly', start_date TEXT NOT NULL, periods INTEGER DEFAULT 12,
 project_id INTEGER, anonymous INTEGER DEFAULT 0, status TEXT DEFAULT 'active',
 notes TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE pledge_fulfillments (id INTEGER PRIMARY KEY, fund_id INTEGER NOT NULL,
 pledge_id INTEGER NOT NULL REFERENCES pledges(id), period_index INTEGER NOT NULL,
 donation_id INTEGER, amount_minor INTEGER NOT NULL, date TEXT NOT NULL);
CREATE TABLE expenses (id INTEGER PRIMARY KEY, fund_id INTEGER NOT NULL REFERENCES users(id),
 title TEXT NOT NULL, expense_category TEXT NOT NULL, source_category TEXT NOT NULL,
 amount_minor INTEGER NOT NULL, project_id INTEGER, beneficiary_category TEXT DEFAULT 'general_community',
 recorder_name TEXT NOT NULL, status TEXT DEFAULT 'pending', approvals_json TEXT DEFAULT '[]',
 required_approvals INTEGER DEFAULT 1, date TEXT NOT NULL, paid_date TEXT DEFAULT '',
 receipt_note TEXT DEFAULT '', notes TEXT DEFAULT '', voided INTEGER DEFAULT 0,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE ledger (id INTEGER PRIMARY KEY, fund_id INTEGER NOT NULL REFERENCES users(id),
 seq INTEGER NOT NULL, type TEXT NOT NULL, payload TEXT NOT NULL,
 prev_hash TEXT NOT NULL, hash TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(fund_id, seq));
CREATE TABLE notifications (id INTEGER PRIMARY KEY, fund_id INTEGER NOT NULL,
 channel TEXT DEFAULT 'log', recipient TEXT DEFAULT '', message TEXT NOT NULL,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE audit_log (id INTEGER PRIMARY KEY, fund_id INTEGER NOT NULL,
 action TEXT NOT NULL, detail TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX idx_projects_fund ON projects(fund_id);
CREATE INDEX idx_donations_fund_date ON donations(fund_id, date);
CREATE INDEX idx_donations_phone ON donations(fund_id, phone_norm);
CREATE INDEX idx_alloc_donation ON allocations(donation_id);
CREATE INDEX idx_alloc_project ON allocations(fund_id, project_id);
CREATE INDEX idx_pledges_fund ON pledges(fund_id);
CREATE INDEX idx_fulfill_pledge ON pledge_fulfillments(pledge_id);
CREATE INDEX idx_expenses_fund ON expenses(fund_id, status);
CREATE INDEX idx_ledger_fund ON ledger(fund_id, seq);
`];

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  let v = row.user_version;
  while (v < MIGRATIONS.length) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      v++;
      db.exec(`PRAGMA user_version=${v}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return db;
}
