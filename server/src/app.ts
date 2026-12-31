import express from 'express';
import type { Response } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import QRCode from 'qrcode';
import type { Db } from './db.js';
import { hashPassword, verifyPassword, signToken, requireAuth, randomCode } from './auth.js';
import type { AuthedRequest } from './auth.js';
import {
  DISCLAIMER, DEFAULT_ZAKAT_ELIGIBLE, aggregateReport, appendLedgerEntry,
  beneficiarySummary, canCommitExpense, categoryBalances, expenseTransition,
  formatMinor, initialExpenseStatus, isDonationCategory, isExpenseCategory,
  maskDonor, matchFulfillment, normalizeArabic, normalizePhone, pledgeSchedule,
  pledgeStatus, projectProgress, requiredApprovals, slugify, toCsv,
  validateAllocationSplit, validateExpenseSource, validateProjectCategory,
  verifyChain, zakatCalc,
} from './domain.js';
import type { Approval, DonorDisplay, ExpenseStatus, Frequency, LedgerEntry, Split } from './domain.js';

type Row = Record<string, unknown>;
const today = () => new Date().toISOString().slice(0, 10);
const int = (v: unknown, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : d; };
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);

export function createApp(db: Db) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const audit = (fundId: number, action: string, detail = '') =>
    db.prepare('INSERT INTO audit_log (fund_id, action, detail) VALUES (?,?,?)').run(fundId, action, detail);
  // Notification channel abstraction: 'log' only today. WhatsApp/SMS providers are
  // pluggable here later — intentionally NOT wired (no credentials, no sending).
  const notify = (fundId: number, recipient: string, message: string) =>
    db.prepare("INSERT INTO notifications (fund_id, channel, recipient, message) VALUES (?,'log',?,?)")
      .run(fundId, recipient, message);

  const fundRow = (fundId: number) =>
    db.prepare('SELECT * FROM users WHERE id=?').get(fundId) as Row | undefined;
  const publicFund = (u: Row) => ({
    id: u.id, name: u.name, email: u.email, slug: u.slug, city: u.city, currency: u.currency,
    small_threshold_minor: u.small_threshold_minor, medium_threshold_minor: u.medium_threshold_minor,
    zakat_eligible: JSON.parse(str(u.zakat_eligible_json, '[]')) as string[],
    donor_display: u.donor_display,
  });
  const eligibleOf = (u: Row): string[] => {
    try { const v = JSON.parse(str(u.zakat_eligible_json, '[]')); return Array.isArray(v) && v.length ? v : DEFAULT_ZAKAT_ELIGIBLE; }
    catch { return DEFAULT_ZAKAT_ELIGIBLE; }
  };

  const allDonations = (fundId: number) =>
    db.prepare('SELECT * FROM donations WHERE fund_id=? ORDER BY date DESC, id DESC').all(fundId) as Row[];
  const allExpenses = (fundId: number) =>
    db.prepare('SELECT * FROM expenses WHERE fund_id=? ORDER BY date DESC, id DESC').all(fundId) as Row[];
  const balances = (fundId: number) => categoryBalances(
    allDonations(fundId) as never, allExpenses(fundId) as never,
  );
  const ledgerChain = (fundId: number): LedgerEntry[] =>
    (db.prepare('SELECT seq, type, payload, prev_hash, hash FROM ledger WHERE fund_id=? ORDER BY seq')
      .all(fundId) as Row[]).map((r) => ({
      seq: int(r.seq), type: str(r.type), payload: str(r.payload),
      prev_hash: str(r.prev_hash), hash: str(r.hash),
    }));
  const appendLedger = (fundId: number, type: string, payload: Record<string, unknown>) => {
    const entry = appendLedgerEntry(ledgerChain(fundId), type, payload);
    db.prepare('INSERT INTO ledger (fund_id, seq, type, payload, prev_hash, hash) VALUES (?,?,?,?,?,?)')
      .run(fundId, entry.seq, entry.type, entry.payload, entry.prev_hash, entry.hash);
    return entry;
  };
  const projectAllocated = (fundId: number, projectId: number): number => {
    const r = db.prepare(`SELECT COALESCE(SUM(a.amount_minor),0) AS s FROM allocations a
      JOIN donations d ON d.id=a.donation_id
      WHERE a.fund_id=? AND a.project_id=? AND d.voided=0`).get(fundId, projectId) as Row;
    return int(r.s);
  };
  const projectView = (fundId: number, p: Row) => ({
    ...p, progress: projectProgress(int(p.goal_minor), projectAllocated(fundId, int(p.id))),
  });

  // Simple in-memory rate limit for public endpoints.
  const hits = new Map<string, { n: number; reset: number }>();
  const rateLimit = (req: AuthedRequest, res: Response, next: () => void) => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const h = hits.get(key);
    if (!h || now > h.reset) hits.set(key, { n: 1, reset: now + 60000 });
    else if (++h.n > 240) { res.status(429).json({ error: 'طلبات كثيرة — حاول بعد قليل' }); return; }
    next();
  };

  app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'waqf', version: '0.1.0', disclaimer: DISCLAIMER }));

  // ---------- Auth ----------
  app.post('/api/auth/register', (req, res) => {
    const { name, email, password, slug, city, currency } = req.body ?? {};
    if (!str(name).trim() || !str(email).includes('@') || str(password).length < 6) {
      res.status(400).json({ error: 'الاسم والبريد وكلمة مرور (6+ أحرف) مطلوبة' }); return;
    }
    const finalSlug = slugify(str(slug) || str(email).split('@')[0]);
    try {
      const info = db.prepare(`INSERT INTO users (name, email, password_hash, slug, city, currency)
        VALUES (?,?,?,?,?,?)`).run(str(name).trim(), str(email).toLowerCase().trim(),
        hashPassword(str(password)), finalSlug, str(city), str(currency, 'ILS') || 'ILS');
      const id = Number(info.lastInsertRowid);
      audit(id, 'register', finalSlug);
      res.status(201).json({ token: signToken(id), fund: publicFund(fundRow(id)!) });
    } catch { res.status(409).json({ error: 'البريد أو الرابط المختصر مستخدم مسبقًا' }); }
  });
  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body ?? {};
    const u = db.prepare('SELECT * FROM users WHERE email=?').get(str(email).toLowerCase().trim()) as Row | undefined;
    if (!u || !verifyPassword(str(password), str(u.password_hash))) {
      res.status(401).json({ error: 'بيانات الدخول غير صحيحة' }); return;
    }
    res.json({ token: signToken(int(u.id)), fund: publicFund(u) });
  });
  app.post('/api/auth/logout', (_req, res) => res.json({ ok: true }));

  // ---------- Public transparency + zakat calculator ----------
  app.post('/api/public/zakat-calc', rateLimit, (req, res) => {
    res.json(zakatCalc(req.body ?? {}));
  });
  app.get('/api/public/fund/:slug', rateLimit, (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE slug=?').get(req.params.slug) as Row | undefined;
    if (!u) { res.status(404).json({ error: 'الصندوق غير موجود' }); return; }
    const fundId = int(u.id);
    const chain = ledgerChain(fundId);
    const projects = (db.prepare("SELECT * FROM projects WHERE fund_id=? ORDER BY id").all(fundId) as Row[])
      .map((p) => {
        const v = projectView(fundId, p);
        return {
          id: p.id, name: p.name, description: p.description, status: p.status,
          category_restriction: p.category_restriction, beneficiary_category: p.beneficiary_category,
          goal_minor: p.goal_minor, progress: v.progress,
        };
      });
    // Recent ledger entries: payloads are stored public-safe (masked donors, no phones).
    const recent = chain.slice(-30).reverse().map((e) => ({
      seq: e.seq, type: e.type, hash: e.hash, prev_hash: e.prev_hash,
      data: JSON.parse(e.payload) as Record<string, unknown>,
    }));
    res.json({
      fund: { name: u.name, slug: u.slug, city: u.city, currency: u.currency },
      disclaimer: DISCLAIMER,
      balances: balances(fundId),
      projects,
      beneficiaries: beneficiarySummary(allExpenses(fundId) as never),
      recent_ledger: recent,
      chain: verifyChain(chain),
    });
  });

  const auth = requireAuth(db);
  app.use('/api', (req, res, next) => {
    if (req.path.startsWith('/auth/') || req.path.startsWith('/public/') || req.path === '/health') { next(); return; }
    auth(req as AuthedRequest, res, next);
  });

  app.get('/api/me', (req: AuthedRequest, res) => res.json({ fund: publicFund(fundRow(req.fundId!)!) }));
  app.put('/api/settings', (req: AuthedRequest, res) => {
    const b = req.body ?? {};
    const cur = fundRow(req.fundId!)!;
    const eligible = Array.isArray(b.zakat_eligible)
      ? (b.zakat_eligible as string[]).filter((c) => isExpenseCategory(c)) : eligibleOf(cur);
    db.prepare(`UPDATE users SET name=?, city=?, currency=?, small_threshold_minor=?,
      medium_threshold_minor=?, zakat_eligible_json=?, donor_display=? WHERE id=?`).run(
      str(b.name, str(cur.name)).trim() || str(cur.name), str(b.city, str(cur.city)),
      str(b.currency, str(cur.currency)) || 'ILS',
      Math.max(0, int(b.small_threshold_minor, int(cur.small_threshold_minor))),
      Math.max(0, int(b.medium_threshold_minor, int(cur.medium_threshold_minor))),
      JSON.stringify(eligible),
      b.donor_display === 'full' ? 'full' : 'initials', req.fundId!);
    audit(req.fundId!, 'settings.update');
    res.json({ fund: publicFund(fundRow(req.fundId!)!) });
  });

  // ---------- Dashboard ----------
  app.get('/api/dashboard', (req: AuthedRequest, res) => {
    const fundId = req.fundId!;
    const dons = allDonations(fundId); const exps = allExpenses(fundId);
    const month = today().slice(0, 7);
    const inMonth = dons.filter((d) => !d.voided && str(d.date).startsWith(month))
      .reduce((s, d) => s + int(d.amount_minor), 0);
    const outMonth = exps.filter((e) => !e.voided && e.status !== 'rejected'
      && (e.status === 'approved' || e.status === 'paid') && str(e.date).startsWith(month))
      .reduce((s, e) => s + int(e.amount_minor), 0);
    const pledges = db.prepare("SELECT * FROM pledges WHERE fund_id=? AND status='active'").all(fundId) as Row[];
    let overduePledges = 0;
    for (const p of pledges) {
      const sched = pledgeSchedule(str(p.start_date), str(p.frequency) as Frequency, int(p.periods), int(p.amount_minor));
      const ful = db.prepare('SELECT period_index, amount_minor FROM pledge_fulfillments WHERE pledge_id=?')
        .all(int(p.id)) as never[];
      if (pledgeStatus(sched, ful, today()).overdue_count > 0) overduePledges++;
    }
    res.json({
      balances: balances(fundId), month_in_minor: inMonth, month_out_minor: outMonth,
      pending_approvals: exps.filter((e) => e.status === 'pending' && !e.voided).length,
      overdue_pledges: overduePledges,
      donations_count: dons.filter((d) => !d.voided).length,
      projects: (db.prepare('SELECT * FROM projects WHERE fund_id=? ORDER BY id').all(fundId) as Row[])
        .map((p) => projectView(fundId, p)),
      chain: verifyChain(ledgerChain(fundId)),
      disclaimer: DISCLAIMER,
    });
  });

  // ---------- Projects ----------
  app.get('/api/projects', (req: AuthedRequest, res) => {
    res.json((db.prepare('SELECT * FROM projects WHERE fund_id=? ORDER BY id DESC').all(req.fundId!) as Row[])
      .map((p) => projectView(req.fundId!, p)));
  });
  app.post('/api/projects', (req: AuthedRequest, res) => {
    const b = req.body ?? {};
    if (!str(b.name).trim()) { res.status(400).json({ error: 'اسم المشروع مطلوب' }); return; }
    const restriction = str(b.category_restriction, 'any');
    if (restriction !== 'any' && !isDonationCategory(restriction)) {
      res.status(400).json({ error: 'فئة تقييد غير صالحة' }); return;
    }
    const info = db.prepare(`INSERT INTO projects (fund_id, name, name_norm, description, goal_minor,
      category_restriction, beneficiary_category, start_date, end_date, status)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(req.fundId!, str(b.name).trim(), normalizeArabic(str(b.name)),
      str(b.description), Math.max(0, int(b.goal_minor)), restriction,
      str(b.beneficiary_category, 'general_community'), str(b.start_date), str(b.end_date),
      ['active', 'completed', 'paused'].includes(str(b.status)) ? str(b.status) : 'active');
    audit(req.fundId!, 'project.create', str(b.name));
    const p = db.prepare('SELECT * FROM projects WHERE id=? AND fund_id=?')
      .get(Number(info.lastInsertRowid), req.fundId!) as Row;
    res.status(201).json(projectView(req.fundId!, p));
  });
  app.get('/api/projects/:id', (req: AuthedRequest, res) => {
    const p = db.prepare('SELECT * FROM projects WHERE id=? AND fund_id=?')
      .get(int(req.params.id), req.fundId!) as Row | undefined;
    if (!p) { res.status(404).json({ error: 'المشروع غير موجود' }); return; }
    const allocs = db.prepare(`SELECT a.*, d.receipt_code, d.category, d.date, d.donor_name, d.anonymous
      FROM allocations a JOIN donations d ON d.id=a.donation_id
      WHERE a.fund_id=? AND a.project_id=? AND d.voided=0 ORDER BY d.date DESC`)
      .all(req.fundId!, int(p.id)) as Row[];
    const exps = db.prepare('SELECT * FROM expenses WHERE fund_id=? AND project_id=? ORDER BY date DESC')
      .all(req.fundId!, int(p.id));
    res.json({ ...projectView(req.fundId!, p), allocations: allocs, expenses: exps });
  });
  app.put('/api/projects/:id', (req: AuthedRequest, res) => {
    const p = db.prepare('SELECT * FROM projects WHERE id=? AND fund_id=?')
      .get(int(req.params.id), req.fundId!) as Row | undefined;
    if (!p) { res.status(404).json({ error: 'المشروع غير موجود' }); return; }
    const b = req.body ?? {};
    db.prepare(`UPDATE projects SET name=?, name_norm=?, description=?, goal_minor=?,
      category_restriction=?, beneficiary_category=?, start_date=?, end_date=?, status=?
      WHERE id=? AND fund_id=?`).run(
      str(b.name, str(p.name)).trim() || str(p.name), normalizeArabic(str(b.name, str(p.name))),
      str(b.description, str(p.description)), Math.max(0, int(b.goal_minor, int(p.goal_minor))),
      str(b.category_restriction, str(p.category_restriction)),
      str(b.beneficiary_category, str(p.beneficiary_category)),
      str(b.start_date, str(p.start_date)), str(b.end_date, str(p.end_date)),
      ['active', 'completed', 'paused'].includes(str(b.status)) ? str(b.status) : str(p.status),
      int(p.id), req.fundId!);
    audit(req.fundId!, 'project.update', str(p.name));
    res.json(projectView(req.fundId!,
      db.prepare('SELECT * FROM projects WHERE id=?').get(int(p.id)) as Row));
  });
  app.delete('/api/projects/:id', (req: AuthedRequest, res) => {
    const used = db.prepare('SELECT COUNT(*) AS c FROM allocations WHERE fund_id=? AND project_id=?')
      .get(req.fundId!, int(req.params.id)) as Row;
    if (int(used.c) > 0) { res.status(409).json({ error: 'لا يمكن حذف مشروع له تخصيصات — أوقفه بدلًا من ذلك' }); return; }
    db.prepare('DELETE FROM projects WHERE id=? AND fund_id=?').run(int(req.params.id), req.fundId!);
    audit(req.fundId!, 'project.delete', req.params.id);
    res.json({ ok: true });
  });

  // ---------- Donations ----------
  const createDonation = (fundId: number, b: Row): { status: number; body: Row } => {
    const fund = fundRow(fundId)!;
    const category = str(b.category, 'general');
    const amount = int(b.amount_minor);
    if (!isDonationCategory(category)) return { status: 400, body: { error: 'فئة تبرع غير صالحة' } };
    if (amount <= 0) return { status: 400, body: { error: 'المبلغ يجب أن يكون أكبر من صفر' } };
    let splits: Split[] = Array.isArray(b.allocations)
      ? (b.allocations as Row[]).map((s) => ({ project_id: int(s.project_id), amount_minor: int(s.amount_minor) }))
      : [];
    if (!splits.length && int(b.project_id) > 0) splits = [{ project_id: int(b.project_id), amount_minor: amount }];
    const splitCheck = validateAllocationSplit(amount, splits);
    if (!splitCheck.ok) return { status: 400, body: { error: splitCheck.error! } };
    for (const s of splits) {
      const p = db.prepare('SELECT * FROM projects WHERE id=? AND fund_id=?').get(s.project_id, fundId) as Row | undefined;
      if (!p) return { status: 400, body: { error: 'مشروع التخصيص غير موجود' } };
      const rc = validateProjectCategory(category, str(p.category_restriction));
      if (!rc.ok) return { status: 400, body: { error: rc.error! } };
    }
    const anonymous = b.anonymous ? 1 : 0;
    const isPrincipal = category === 'waqf' && b.is_principal !== false ? 1 : 0;
    const code = randomCode('WQF');
    const date = str(b.date) || today();
    const info = db.prepare(`INSERT INTO donations (fund_id, donor_name, donor_name_norm, donor_phone,
      phone_norm, category, amount_minor, method, date, anonymous, is_principal, receipt_code, notes, pledge_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(fundId, str(b.donor_name).trim(),
      normalizeArabic(str(b.donor_name)), str(b.donor_phone), normalizePhone(str(b.donor_phone)),
      category, amount, ['cash', 'transfer', 'other'].includes(str(b.method)) ? str(b.method) : 'cash',
      date, anonymous, isPrincipal, code, str(b.notes), int(b.pledge_id) || null);
    const id = Number(info.lastInsertRowid);
    for (const s of splits) {
      db.prepare('INSERT INTO allocations (fund_id, donation_id, project_id, amount_minor) VALUES (?,?,?,?)')
        .run(fundId, id, s.project_id, s.amount_minor);
    }
    const masked = maskDonor(str(b.donor_name), anonymous, str(fund.donor_display) as DonorDisplay);
    appendLedger(fundId, 'donation', {
      amount_minor: amount, category, date, donor: masked, receipt_code: code,
      allocations: splits.map((s) => `${s.project_id}:${s.amount_minor}`).join(','),
    });
    audit(fundId, 'donation.create', `${code} ${category} ${amount}`);
    if (str(b.donor_phone)) notify(fundId, normalizePhone(str(b.donor_phone)), `شكرًا لتبرعك — إيصال ${code} بمبلغ ${formatMinor(amount)} ${str(fund.currency)} (سجلّ فقط)`);
    const row = db.prepare('SELECT * FROM donations WHERE id=?').get(id) as Row;
    return { status: 201, body: { ...row, allocations: splits } };
  };

  app.get('/api/donations', (req: AuthedRequest, res) => {
    const q = normalizeArabic(str(req.query.q as string));
    let rows = allDonations(req.fundId!);
    if (q) rows = rows.filter((d) => str(d.donor_name_norm).includes(q)
      || str(d.phone_norm).includes(q) || str(d.receipt_code).toLowerCase().includes(q));
    if (req.query.category) rows = rows.filter((d) => d.category === req.query.category);
    res.json(rows.map((d) => ({
      ...d,
      allocations: db.prepare('SELECT project_id, amount_minor FROM allocations WHERE donation_id=? AND fund_id=?')
        .all(int(d.id), req.fundId!),
    })));
  });
  app.post('/api/donations', (req: AuthedRequest, res) => {
    const r = createDonation(req.fundId!, req.body ?? {});
    res.status(r.status).json(r.body);
  });
  app.post('/api/donations/:id/void', (req: AuthedRequest, res) => {
    const d = db.prepare('SELECT * FROM donations WHERE id=? AND fund_id=?')
      .get(int(req.params.id), req.fundId!) as Row | undefined;
    if (!d) { res.status(404).json({ error: 'التبرع غير موجود' }); return; }
    if (d.voided) { res.status(409).json({ error: 'التبرع ملغى مسبقًا' }); return; }
    db.prepare('UPDATE donations SET voided=1 WHERE id=? AND fund_id=?').run(int(d.id), req.fundId!);
    appendLedger(req.fundId!, 'donation_void', {
      amount_minor: int(d.amount_minor), category: str(d.category), date: today(),
      receipt_code: str(d.receipt_code),
    });
    audit(req.fundId!, 'donation.void', str(d.receipt_code));
    res.json({ ok: true });
  });
  app.get('/api/donations/:id/receipt', async (req: AuthedRequest, res) => {
    const d = db.prepare('SELECT * FROM donations WHERE id=? AND fund_id=?')
      .get(int(req.params.id), req.fundId!) as Row | undefined;
    if (!d) { res.status(404).json({ error: 'التبرع غير موجود' }); return; }
    const fund = fundRow(req.fundId!)!;
    const text = `Waqf receipt ${str(d.receipt_code)} | fund ${str(fund.slug)} | ${formatMinor(int(d.amount_minor))} ${str(fund.currency)} | ${str(d.category)} | ${str(d.date)} | verify: /fund/${str(fund.slug)}`;
    const qr = await QRCode.toDataURL(text, { width: 280, margin: 1 });
    res.json({
      receipt_code: d.receipt_code, fund_name: fund.name, slug: fund.slug, currency: fund.currency,
      donor_display: maskDonor(str(d.donor_name), int(d.anonymous), 'full'),
      anonymous: d.anonymous, category: d.category, amount_minor: d.amount_minor,
      method: d.method, date: d.date, voided: d.voided, qr_data_url: qr, qr_text: text,
      disclaimer: DISCLAIMER,
    });
  });

  // ---------- Pledges ----------
  const pledgeView = (p: Row): Row => {
    const schedule = pledgeSchedule(str(p.start_date), str(p.frequency) as Frequency, int(p.periods), int(p.amount_minor));
    const ful = db.prepare('SELECT period_index, amount_minor, date, donation_id FROM pledge_fulfillments WHERE pledge_id=? ORDER BY period_index')
      .all(int(p.id)) as Row[];
    return { ...p, schedule: pledgeStatus(schedule, ful as never, today()), fulfillments: ful };
  };
  app.get('/api/pledges', (req: AuthedRequest, res) => {
    res.json((db.prepare('SELECT * FROM pledges WHERE fund_id=? ORDER BY id DESC').all(req.fundId!) as Row[])
      .map(pledgeView));
  });
  app.post('/api/pledges', (req: AuthedRequest, res) => {
    const b = req.body ?? {};
    if (int(b.amount_minor) <= 0 || !str(b.start_date)) {
      res.status(400).json({ error: 'المبلغ وتاريخ البدء مطلوبان' }); return;
    }
    const category = str(b.category, 'sadaqah');
    if (!isDonationCategory(category)) { res.status(400).json({ error: 'فئة غير صالحة' }); return; }
    const info = db.prepare(`INSERT INTO pledges (fund_id, donor_name, donor_phone, phone_norm, category,
      amount_minor, frequency, start_date, periods, project_id, anonymous, notes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(req.fundId!, str(b.donor_name).trim(), str(b.donor_phone),
      normalizePhone(str(b.donor_phone)), category, int(b.amount_minor),
      b.frequency === 'weekly' ? 'weekly' : 'monthly', str(b.start_date),
      Math.min(120, Math.max(1, int(b.periods, 12))), int(b.project_id) || null,
      b.anonymous ? 1 : 0, str(b.notes));
    audit(req.fundId!, 'pledge.create', str(b.donor_name));
    res.status(201).json(pledgeView(db.prepare('SELECT * FROM pledges WHERE id=?')
      .get(Number(info.lastInsertRowid)) as Row));
  });
  app.put('/api/pledges/:id', (req: AuthedRequest, res) => {
    const p = db.prepare('SELECT * FROM pledges WHERE id=? AND fund_id=?')
      .get(int(req.params.id), req.fundId!) as Row | undefined;
    if (!p) { res.status(404).json({ error: 'التعهد غير موجود' }); return; }
    const b = req.body ?? {};
    db.prepare('UPDATE pledges SET status=?, notes=? WHERE id=? AND fund_id=?').run(
      ['active', 'completed', 'cancelled'].includes(str(b.status)) ? str(b.status) : str(p.status),
      str(b.notes, str(p.notes)), int(p.id), req.fundId!);
    res.json(pledgeView(db.prepare('SELECT * FROM pledges WHERE id=?').get(int(p.id)) as Row));
  });
  app.delete('/api/pledges/:id', (req: AuthedRequest, res) => {
    db.prepare('DELETE FROM pledge_fulfillments WHERE pledge_id=? AND fund_id=?').run(int(req.params.id), req.fundId!);
    db.prepare('DELETE FROM pledges WHERE id=? AND fund_id=?').run(int(req.params.id), req.fundId!);
    audit(req.fundId!, 'pledge.delete', req.params.id);
    res.json({ ok: true });
  });
  app.post('/api/pledges/:id/fulfill', (req: AuthedRequest, res) => {
    const p = db.prepare('SELECT * FROM pledges WHERE id=? AND fund_id=?')
      .get(int(req.params.id), req.fundId!) as Row | undefined;
    if (!p) { res.status(404).json({ error: 'التعهد غير موجود' }); return; }
    const amount = int((req.body ?? {}).amount_minor);
    const date = str((req.body ?? {}).date) || today();
    const schedule = pledgeSchedule(str(p.start_date), str(p.frequency) as Frequency, int(p.periods), int(p.amount_minor));
    const ful = db.prepare('SELECT period_index, amount_minor FROM pledge_fulfillments WHERE pledge_id=?')
      .all(int(p.id)) as never[];
    const matched = matchFulfillment(schedule, ful, amount);
    const matchedSum = matched.reduce((s, m) => s + m.amount_minor, 0);
    if (amount <= 0 || matchedSum !== amount) {
      res.status(400).json({ error: 'المبلغ يتجاوز المتبقي من التعهد أو غير صالح' }); return;
    }
    const donation = createDonation(req.fundId!, {
      donor_name: p.donor_name, donor_phone: p.donor_phone, category: p.category,
      amount_minor: amount, method: str((req.body ?? {}).method, 'cash'), date,
      anonymous: int(p.anonymous), pledge_id: int(p.id),
      project_id: int(p.project_id) || undefined,
      notes: `وفاء تعهد #${int(p.id)}`,
    });
    if (donation.status !== 201) { res.status(donation.status).json(donation.body); return; }
    for (const m of matched) {
      db.prepare(`INSERT INTO pledge_fulfillments (fund_id, pledge_id, period_index, donation_id, amount_minor, date)
        VALUES (?,?,?,?,?,?)`).run(req.fundId!, int(p.id), m.period_index, int(donation.body.id), m.amount_minor, date);
    }
    const view = pledgeView(db.prepare('SELECT * FROM pledges WHERE id=?').get(int(p.id)) as Row);
    if ((view.schedule as { completed: boolean }).completed) {
      db.prepare("UPDATE pledges SET status='completed' WHERE id=?").run(int(p.id));
      view.status = 'completed';
    }
    audit(req.fundId!, 'pledge.fulfill', `#${int(p.id)} ${amount}`);
    res.status(201).json({ pledge: view, donation: donation.body, matched });
  });

  // ---------- Expenses + approval workflow ----------
  app.get('/api/expenses', (req: AuthedRequest, res) => {
    let rows = allExpenses(req.fundId!);
    if (req.query.status) rows = rows.filter((e) => e.status === req.query.status);
    res.json(rows.map((e) => ({ ...e, approvals: JSON.parse(str(e.approvals_json, '[]')) })));
  });
  app.post('/api/expenses', (req: AuthedRequest, res) => {
    const fundId = req.fundId!;
    const fund = fundRow(fundId)!;
    const b = req.body ?? {};
    const amount = int(b.amount_minor);
    const source = str(b.source_category, 'general');
    const expCat = str(b.expense_category, 'other');
    if (!str(b.title).trim() || amount <= 0) { res.status(400).json({ error: 'العنوان والمبلغ مطلوبان' }); return; }
    const rule = validateExpenseSource(source, expCat, eligibleOf(fund));
    if (!rule.ok) { res.status(400).json({ error: rule.error }); return; }
    const balance = balances(fundId).find((x) => x.category === source)!;
    const commit = canCommitExpense(balance, amount);
    if (!commit.ok) { res.status(400).json({ error: commit.error }); return; }
    if (int(b.project_id) > 0) {
      const p = db.prepare('SELECT id FROM projects WHERE id=? AND fund_id=?').get(int(b.project_id), fundId);
      if (!p) { res.status(400).json({ error: 'المشروع غير موجود' }); return; }
    }
    const required = requiredApprovals(amount, int(fund.small_threshold_minor), int(fund.medium_threshold_minor));
    const status = initialExpenseStatus(required);
    const recorder = str(b.recorder_name).trim() || str(fund.name);
    const date = str(b.date) || today();
    const info = db.prepare(`INSERT INTO expenses (fund_id, title, expense_category, source_category,
      amount_minor, project_id, beneficiary_category, recorder_name, status, approvals_json,
      required_approvals, date, receipt_note, notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      fundId, str(b.title).trim(), expCat, source, amount, int(b.project_id) || null,
      str(b.beneficiary_category, 'general_community'), recorder, status, '[]', required, date,
      str(b.receipt_note), str(b.notes));
    const id = Number(info.lastInsertRowid);
    appendLedger(fundId, 'expense', {
      amount_minor: amount, date, expense_category: expCat, source_category: source,
      status, title: str(b.title).trim(),
    });
    audit(fundId, 'expense.create', `${str(b.title)} ${amount} ${status}`);
    if (status === 'pending') notify(fundId, '', `مصروف بانتظار الاعتماد: ${str(b.title)} (${formatMinor(amount)}) — يلزم ${required} معتمِد`);
    const row = db.prepare('SELECT * FROM expenses WHERE id=?').get(id) as Row;
    res.status(201).json({ ...row, approvals: [], warning: commit.warning || null });
  });
  const expenseAction = (action: 'approve' | 'reject' | 'pay') =>
    (req: AuthedRequest, res: Response) => {
      const e = db.prepare('SELECT * FROM expenses WHERE id=? AND fund_id=?')
        .get(int(req.params.id), req.fundId!) as Row | undefined;
      if (!e) { res.status(404).json({ error: 'المصروف غير موجود' }); return; }
      const approvals = JSON.parse(str(e.approvals_json, '[]')) as Approval[];
      const actor = str((req.body ?? {}).approver_name).trim();
      const result = expenseTransition(str(e.status) as ExpenseStatus, action, actor,
        str(e.recorder_name), approvals, int(e.required_approvals), today());
      if (!result.ok) { res.status(400).json({ error: result.error }); return; }
      db.prepare('UPDATE expenses SET status=?, approvals_json=?, paid_date=? WHERE id=? AND fund_id=?').run(
        result.status!, JSON.stringify(result.approvals),
        action === 'pay' ? today() : str(e.paid_date), int(e.id), req.fundId!);
      appendLedger(req.fundId!, `expense_${action}`, {
        amount_minor: int(e.amount_minor), date: today(), expense_id: int(e.id),
        status: result.status!, title: str(e.title),
      });
      audit(req.fundId!, `expense.${action}`, `${str(e.title)} by ${actor || 'system'}`);
      const row = db.prepare('SELECT * FROM expenses WHERE id=?').get(int(e.id)) as Row;
      res.json({ ...row, approvals: result.approvals });
    };
  app.post('/api/expenses/:id/approve', expenseAction('approve'));
  app.post('/api/expenses/:id/reject', expenseAction('reject'));
  app.post('/api/expenses/:id/pay', expenseAction('pay'));
  app.delete('/api/expenses/:id', (req: AuthedRequest, res) => {
    const e = db.prepare('SELECT * FROM expenses WHERE id=? AND fund_id=?')
      .get(int(req.params.id), req.fundId!) as Row | undefined;
    if (!e) { res.status(404).json({ error: 'المصروف غير موجود' }); return; }
    if (e.status === 'paid') { res.status(409).json({ error: 'لا يمكن حذف مصروف مدفوع' }); return; }
    db.prepare('UPDATE expenses SET voided=1 WHERE id=? AND fund_id=?').run(int(e.id), req.fundId!);
    appendLedger(req.fundId!, 'expense_void', {
      amount_minor: int(e.amount_minor), date: today(), expense_id: int(e.id), title: str(e.title),
    });
    audit(req.fundId!, 'expense.void', str(e.title));
    res.json({ ok: true });
  });

  // ---------- Reports, CSV, donor statement, ledger, logs ----------
  app.get('/api/reports/summary', (req: AuthedRequest, res) => {
    const year = int(req.query.year as string) || undefined;
    const report = aggregateReport(allDonations(req.fundId!) as never, allExpenses(req.fundId!) as never, year);
    const projectNames = new Map((db.prepare('SELECT id, name FROM projects WHERE fund_id=?')
      .all(req.fundId!) as Row[]).map((p) => [int(p.id), str(p.name)]));
    res.json({
      ...report,
      top_projects: report.top_projects.map((t) => ({ ...t, name: projectNames.get(t.project_id) || `#${t.project_id}` })),
      balances: balances(req.fundId!),
      beneficiaries: beneficiarySummary(allExpenses(req.fundId!) as never),
    });
  });
  const sendCsv = (res: Response, name: string, csv: string) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(csv);
  };
  app.get('/api/reports/donations.csv', (req: AuthedRequest, res) => {
    const rows = allDonations(req.fundId!).filter((d) => !d.voided).map((d) => [
      str(d.date), str(d.receipt_code), d.anonymous ? 'فاعل خير' : str(d.donor_name),
      str(d.category), formatMinor(int(d.amount_minor)), str(d.method),
    ]);
    sendCsv(res, 'waqf-donations.csv', toCsv(['التاريخ', 'الإيصال', 'المتبرع', 'الفئة', 'المبلغ', 'الطريقة'], rows));
  });
  app.get('/api/reports/expenses.csv', (req: AuthedRequest, res) => {
    const rows = allExpenses(req.fundId!).filter((e) => !e.voided).map((e) => [
      str(e.date), str(e.title), str(e.expense_category), str(e.source_category),
      formatMinor(int(e.amount_minor)), str(e.status), str(e.recorder_name),
    ]);
    sendCsv(res, 'waqf-expenses.csv',
      toCsv(['التاريخ', 'العنوان', 'فئة المصروف', 'مصدر التمويل', 'المبلغ', 'الحالة', 'المسجّل'], rows));
  });
  app.get('/api/reports/annual.csv', (req: AuthedRequest, res) => {
    const year = int(req.query.year as string) || new Date().getFullYear();
    const r = aggregateReport(allDonations(req.fundId!) as never, allExpenses(req.fundId!) as never, year);
    const rows: Array<Array<string | number>> = [
      ['السنة', year], ['إجمالي الوارد', formatMinor(r.total_in_minor)],
      ['إجمالي الصادر المعتمد', formatMinor(r.total_out_minor)],
      ['الرصيد', formatMinor(r.balance_minor)], ['نسبة المصروفات %', r.expense_ratio_pct],
      ...Object.entries(r.by_category).map(([c, v]) => [`فئة ${c} وارد`, formatMinor(v.received_minor)]),
      ...Object.entries(r.by_category).map(([c, v]) => [`فئة ${c} صادر`, formatMinor(v.spent_minor)]),
      ...r.by_month.map((m) => [`شهر ${m.month} وارد/صادر`, `${formatMinor(m.in_minor)} / ${formatMinor(m.out_minor)}`]),
    ];
    sendCsv(res, `waqf-annual-${year}.csv`, toCsv(['البند', 'القيمة'], rows));
  });
  app.get('/api/donor-statement', (req: AuthedRequest, res) => {
    const phone = normalizePhone(str(req.query.phone as string));
    if (!phone) { res.status(400).json({ error: 'رقم هاتف المتبرع مطلوب' }); return; }
    const rows = db.prepare(`SELECT * FROM donations WHERE fund_id=? AND phone_norm=? AND voided=0
      ORDER BY date`).all(req.fundId!, phone) as Row[];
    const fund = fundRow(req.fundId!)!;
    res.json({
      phone, fund_name: fund.name, currency: fund.currency,
      donor_name: rows[0] ? str(rows[0].donor_name) : '',
      total_minor: rows.reduce((s, d) => s + int(d.amount_minor), 0),
      donations: rows, disclaimer: DISCLAIMER,
    });
  });
  app.get('/api/ledger', (req: AuthedRequest, res) => {
    const chain = ledgerChain(req.fundId!);
    res.json({
      chain: verifyChain(chain),
      entries: chain.slice(-100).reverse().map((e) => ({ ...e, data: JSON.parse(e.payload) })),
    });
  });
  app.get('/api/beneficiaries', (req: AuthedRequest, res) => {
    res.json(beneficiarySummary(allExpenses(req.fundId!) as never));
  });
  app.get('/api/notifications', (req: AuthedRequest, res) => {
    res.json(db.prepare('SELECT * FROM notifications WHERE fund_id=? ORDER BY id DESC LIMIT 100').all(req.fundId!));
  });
  app.get('/api/audit', (req: AuthedRequest, res) => {
    res.json(db.prepare('SELECT * FROM audit_log WHERE fund_id=? ORDER BY id DESC LIMIT 100').all(req.fundId!));
  });
  app.post('/api/zakat-calc', (req, res) => res.json(zakatCalc(req.body ?? {})));

  // Static client (production) with SPA fallback incl. /fund/:slug.
  const dist = join(process.cwd(), 'dist-client');
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) { next(); return; }
      res.sendFile(join(dist, 'index.html'));
    });
  }
  return app;
}
