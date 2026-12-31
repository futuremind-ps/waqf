import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { openDb } from '../src/db.ts';
import { createApp } from '../src/app.ts';
import { seedDemo } from '../src/seed.ts';

let server: Server; let base = ''; let token = ''; let token2 = '';
let projectId = 0; let donationId = 0;

before(async () => {
  const db = openDb(':memory:');
  seedDemo(db);
  server = createApp(db).listen(0);
  await new Promise<void>((r) => server.once('listening', r));
  const addr = server.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}`;
});
after(() => server.close());

const call = async (path: string, opts: { method?: string; body?: unknown; token?: string } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* csv etc */ }
  return { status: res.status, json, text, headers: res.headers };
};

test('health + demo login', async () => {
  const h = await call('/api/health');
  assert.equal(h.status, 200); assert.equal(h.json.app, 'waqf');
  const login = await call('/api/auth/login', { method: 'POST', body: { email: 'demo@waqf.app', password: 'demo1234' } });
  assert.equal(login.status, 200);
  token = login.json.token as string;
  assert.ok(token);
  const bad = await call('/api/auth/login', { method: 'POST', body: { email: 'demo@waqf.app', password: 'wrong-pass' } });
  assert.equal(bad.status, 401);
});

test('auth required and fund isolation', async () => {
  assert.equal((await call('/api/dashboard')).status, 401);
  const reg = await call('/api/auth/register', {
    method: 'POST',
    body: { name: 'صندوق آخر', email: 'other@waqf.app', password: 'secret123', slug: 'other-fund' },
  });
  assert.equal(reg.status, 201);
  token2 = reg.json.token as string;
  const otherProjects = await call('/api/projects', { token: token2 });
  assert.deepEqual(otherProjects.json, []);
  const dash = await call('/api/dashboard', { token: token2 });
  assert.equal(dash.json.donations_count, 0);
});

test('dashboard KPIs from seed', async () => {
  const dash = await call('/api/dashboard', { token });
  assert.equal(dash.status, 200);
  assert.ok((dash.json.donations_count as number) >= 20);
  assert.ok((dash.json.pending_approvals as number) >= 2);
  assert.equal((dash.json.chain as { valid: boolean }).valid, true);
  const balances = dash.json.balances as Array<{ category: string; balance_minor: number }>;
  assert.ok(balances.every((b) => b.balance_minor >= 0));
});

test('project create + donation with allocation split + receipt QR', async () => {
  const p = await call('/api/projects', {
    method: 'POST', token,
    body: { name: 'مشروع اختبار', goal_minor: 1000000, category_restriction: 'any' },
  });
  assert.equal(p.status, 201);
  projectId = p.json.id as number;
  const d = await call('/api/donations', {
    method: 'POST', token,
    body: {
      donor_name: 'متبرع اختبار', donor_phone: '0599123456', category: 'sadaqah',
      amount_minor: 100000, method: 'cash',
      allocations: [{ project_id: projectId, amount_minor: 100000 }],
    },
  });
  assert.equal(d.status, 201);
  donationId = d.json.id as number;
  assert.ok(String(d.json.receipt_code).startsWith('WQF-'));
  const receipt = await call(`/api/donations/${donationId}/receipt`, { token });
  assert.equal(receipt.status, 200);
  assert.ok(String(receipt.json.qr_data_url).startsWith('data:image/png'));
  const detail = await call(`/api/projects/${projectId}`, { token });
  assert.equal((detail.json.progress as { allocated_minor: number }).allocated_minor, 100000);
});

test('allocation split mismatch and category restriction rejected', async () => {
  const bad = await call('/api/donations', {
    method: 'POST', token,
    body: { category: 'general', amount_minor: 5000, allocations: [{ project_id: projectId, amount_minor: 4000 }] },
  });
  assert.equal(bad.status, 400);
  const projects = await call('/api/projects', { token });
  const zakatProject = (projects.json as unknown as Array<{ id: number; category_restriction: string }>)
    .find((p) => p.category_restriction === 'zakat')!;
  const restricted = await call('/api/donations', {
    method: 'POST', token,
    body: { category: 'sadaqah', amount_minor: 5000, allocations: [{ project_id: zakatProject.id, amount_minor: 5000 }] },
  });
  assert.equal(restricted.status, 400);
});

test('zakat expense to ineligible category rejected; eligible accepted', async () => {
  const bad = await call('/api/expenses', {
    method: 'POST', token,
    body: { title: 'بناء', expense_category: 'construction', source_category: 'zakat', amount_minor: 10000, recorder_name: 'أمين' },
  });
  assert.equal(bad.status, 400);
  const ok = await call('/api/expenses', {
    method: 'POST', token,
    body: { title: 'مساعدة فقير', expense_category: 'poor', source_category: 'zakat', amount_minor: 10000, recorder_name: 'أمين' },
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.status, 'approved'); // small -> auto-approved
});

test('expense exceeding category balance rejected', async () => {
  const r = await call('/api/expenses', {
    method: 'POST', token,
    body: { title: 'ضخم', expense_category: 'poor', source_category: 'zakat', amount_minor: 999999999, recorder_name: 'أمين' },
  });
  assert.equal(r.status, 400);
});

test('approval flow: self-approve rejected, two approvers, then pay', async () => {
  const e = await call('/api/expenses', {
    method: 'POST', token,
    body: { title: 'مصروف كبير', expense_category: 'poor', source_category: 'zakat', amount_minor: 600000, recorder_name: 'أمين الصندوق' },
  });
  assert.equal(e.status, 201);
  assert.equal(e.json.status, 'pending');
  assert.equal(e.json.required_approvals, 2);
  const id = e.json.id as number;
  const self = await call(`/api/expenses/${id}/approve`, { method: 'POST', token, body: { approver_name: 'أمين الصندوق' } });
  assert.equal(self.status, 400);
  const payEarly = await call(`/api/expenses/${id}/pay`, { method: 'POST', token, body: {} });
  assert.equal(payEarly.status, 400);
  const a1 = await call(`/api/expenses/${id}/approve`, { method: 'POST', token, body: { approver_name: 'ليلى' } });
  assert.equal(a1.json.status, 'pending');
  const dup = await call(`/api/expenses/${id}/approve`, { method: 'POST', token, body: { approver_name: 'ليلى' } });
  assert.equal(dup.status, 400);
  const a2 = await call(`/api/expenses/${id}/approve`, { method: 'POST', token, body: { approver_name: 'عمر' } });
  assert.equal(a2.json.status, 'approved');
  const pay = await call(`/api/expenses/${id}/pay`, { method: 'POST', token, body: {} });
  assert.equal(pay.json.status, 'paid');
});

test('pledge creation + fulfillment creates linked donation', async () => {
  const p = await call('/api/pledges', {
    method: 'POST', token,
    body: { donor_name: 'متعهد', donor_phone: '0599000099', category: 'sadaqah', amount_minor: 20000, frequency: 'monthly', start_date: '2026-01-31', periods: 3 },
  });
  assert.equal(p.status, 201);
  const sched = (p.json.schedule as { periods: Array<{ due_date: string }> }).periods;
  assert.equal(sched[1].due_date, '2026-02-28');
  const id = p.json.id as number;
  const over = await call(`/api/pledges/${id}/fulfill`, { method: 'POST', token, body: { amount_minor: 999999 } });
  assert.equal(over.status, 400);
  const f = await call(`/api/pledges/${id}/fulfill`, { method: 'POST', token, body: { amount_minor: 30000 } });
  assert.equal(f.status, 201);
  const pledge = f.json.pledge as { schedule: { paid_minor: number; completion_pct: number } };
  assert.equal(pledge.schedule.paid_minor, 30000);
  assert.equal(pledge.schedule.completion_pct, 50);
});

test('public fund page: privacy, masked donors, chain badge', async () => {
  const pub = await call('/api/public/fund/waqf-demo');
  assert.equal(pub.status, 200);
  assert.equal((pub.json.chain as { valid: boolean }).valid, true);
  const raw = JSON.stringify(pub.json);
  assert.ok(!raw.includes('0599'), 'public page must not leak donor phones');
  assert.ok(!raw.includes('أبو سامر الحداد'), 'named donors shown as initials by default');
  assert.ok(raw.includes('فاعل خير'), 'anonymous donors masked');
  assert.ok(String(pub.json.disclaimer).includes('لا يعالج مدفوعات'));
  assert.equal((await call('/api/public/fund/nope')).status, 404);
});

test('donation void appends ledger entry and chain stays valid', async () => {
  const v = await call(`/api/donations/${donationId}/void`, { method: 'POST', token, body: {} });
  assert.equal(v.status, 200);
  const ledger = await call('/api/ledger', { token });
  assert.equal((ledger.json.chain as { valid: boolean }).valid, true);
  const types = (ledger.json.entries as Array<{ type: string }>).map((e) => e.type);
  assert.ok(types.includes('donation_void'));
});

test('CSV exports start with UTF-8 BOM bytes', async () => {
  for (const path of ['/api/reports/donations.csv', '/api/reports/expenses.csv', '/api/reports/annual.csv']) {
    const res = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 200);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf], path);
  }
});

test('reports summary, donor statement, audit and notifications', async () => {
  const r = await call('/api/reports/summary', { token });
  assert.equal(r.status, 200);
  assert.ok((r.json.total_in_minor as number) > 0);
  const stmt = await call('/api/donor-statement?phone=0599000001', { token });
  assert.equal(stmt.status, 200);
  assert.ok((stmt.json.total_minor as number) > 0);
  const audit = await call('/api/audit', { token });
  assert.ok((audit.json as unknown as unknown[]).length > 0);
  const notes = await call('/api/notifications', { token });
  assert.ok((notes.json as unknown as unknown[]).length > 0);
});

test('zakat calculator endpoint (public, estimate only)', async () => {
  const r = await call('/api/public/zakat-calc', {
    method: 'POST',
    body: { cash_minor: 10000000, gold_price_per_gram_minor: 20000, nisab_basis: 'gold' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.zakat_minor, 250000);
  assert.ok(String(r.json.disclaimer).includes('ليست فتوى'));
});

test('settings update thresholds and eligible categories', async () => {
  const r = await call('/api/settings', {
    method: 'PUT', token,
    body: { name: 'صندوق وقف الحي', city: 'الخليل', currency: 'ILS', small_threshold_minor: 10000, medium_threshold_minor: 100000, donor_display: 'initials' },
  });
  assert.equal(r.status, 200);
  assert.equal((r.json.fund as { small_threshold_minor: number }).small_threshold_minor, 10000);
});
