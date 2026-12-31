import type { Db } from './db.js';
import { hashPassword, randomCode } from './auth.js';
import {
  appendLedgerEntry, maskDonor, normalizeArabic, normalizePhone,
} from './domain.js';
import type { LedgerEntry } from './domain.js';

// Fictional demo data only — no real donors, funds, or beneficiaries.
export function seedDemo(db: Db): boolean {
  const existing = db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number };
  if (existing.c > 0) return false;

  const info = db.prepare(`INSERT INTO users (name, email, password_hash, slug, city, currency,
    small_threshold_minor, medium_threshold_minor) VALUES (?,?,?,?,?,?,?,?)`).run(
    'صندوق وقف الحي', 'demo@waqf.app', hashPassword('demo1234'), 'waqf-demo',
    'الخليل', 'ILS', 50000, 500000);
  const fundId = Number(info.lastInsertRowid);

  const chain: LedgerEntry[] = [];
  const ledger = (type: string, payload: Record<string, unknown>) => {
    const e = appendLedgerEntry(chain, type, payload);
    chain.push(e);
    db.prepare('INSERT INTO ledger (fund_id, seq, type, payload, prev_hash, hash) VALUES (?,?,?,?,?,?)')
      .run(fundId, e.seq, e.type, e.payload, e.prev_hash, e.hash);
  };
  const d = (monthsAgo: number, day = 10) => {
    const now = new Date();
    const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, day));
    return dt.toISOString().slice(0, 10);
  };

  const project = (name: string, desc: string, goal: number, restriction: string, ben: string) =>
    Number(db.prepare(`INSERT INTO projects (fund_id, name, name_norm, description, goal_minor,
      category_restriction, beneficiary_category, start_date, status) VALUES (?,?,?,?,?,?,?,?, 'active')`)
      .run(fundId, name, normalizeArabic(name), desc, goal, restriction, ben, d(4, 1)).lastInsertRowid);

  const pFamilies = project('كفالة أسر متعففة', 'مساعدات شهرية لأسر الحي المتعففة (بيانات تجريبية خيالية)', 6000000, 'zakat', 'poor_families');
  const pMosque = project('ترميم مسجد الحي', 'صيانة وترميم مرافق المسجد', 9000000, 'any', 'general_community');
  const pStudents = project('منح طلبة الجامعة', 'مساهمة في أقساط طلبة متفوقين', 4000000, 'any', 'students');
  const pWaqf = project('وقفية المحل التجاري', 'أصل وقفي يدرّ عائدًا لصالح الحي', 20000000, 'waqf', 'general_community');

  const donation = (
    name: string, phone: string, category: string, amount: number, monthsAgo: number,
    opts: { anonymous?: boolean; principal?: boolean; projectId?: number; method?: string } = {},
  ) => {
    const code = randomCode('WQF');
    const date = d(monthsAgo, 3 + (chain.length % 20));
    const id = Number(db.prepare(`INSERT INTO donations (fund_id, donor_name, donor_name_norm,
      donor_phone, phone_norm, category, amount_minor, method, date, anonymous, is_principal,
      receipt_code, notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      fundId, name, normalizeArabic(name), phone, normalizePhone(phone), category, amount,
      opts.method || 'transfer', date, opts.anonymous ? 1 : 0,
      category === 'waqf' && opts.principal !== false ? 1 : 0, code, 'بيانات تجريبية خيالية').lastInsertRowid);
    if (opts.projectId) {
      db.prepare('INSERT INTO allocations (fund_id, donation_id, project_id, amount_minor) VALUES (?,?,?,?)')
        .run(fundId, id, opts.projectId, amount);
    }
    ledger('donation', {
      amount_minor: amount, category, date,
      donor: maskDonor(name, !!opts.anonymous, 'initials'), receipt_code: code,
      allocations: opts.projectId ? `${opts.projectId}:${amount}` : '',
    });
    return id;
  };

  // ~20 fictional donations across categories (amounts in minor units).
  donation('أبو سامر الحداد', '0599000001', 'zakat', 1200000, 3, { projectId: pFamilies });
  donation('', '', 'zakat', 800000, 3, { anonymous: true, projectId: pFamilies });
  donation('أم ليلى النجار', '0599000002', 'zakat', 450000, 2, { projectId: pFamilies });
  donation('خالد منصور', '0599000003', 'zakat', 300000, 1, {});
  donation('', '', 'zakat', 250000, 0, { anonymous: true, projectId: pStudents });
  donation('سارة عبد الله', '0599000004', 'sadaqah', 150000, 3, { projectId: pMosque });
  donation('محمود عيسى', '0599000005', 'sadaqah', 200000, 2, { projectId: pStudents });
  donation('', '', 'sadaqah', 100000, 2, { anonymous: true });
  donation('هبة الرنتيسي', '0599000006', 'sadaqah', 75000, 1, { projectId: pMosque });
  donation('عمر فاروق', '0599000007', 'sadaqah', 120000, 0, { projectId: pStudents });
  donation('الحاج أبو نضال', '0599000008', 'waqf', 5000000, 4, { projectId: pWaqf });
  donation('', '', 'waqf', 2000000, 3, { anonymous: true, projectId: pWaqf });
  donation('عائد وقفي — إيجار محل', '', 'waqf', 180000, 1, { principal: false });
  donation('عائد وقفي — إيجار محل', '', 'waqf', 180000, 0, { principal: false });
  donation('لجنة الحي', '', 'general', 400000, 3, { projectId: pMosque });
  donation('نور الدين سعيد', '0599000009', 'general', 90000, 2, {});
  donation('', '', 'general', 60000, 1, { anonymous: true, projectId: pMosque });
  donation('ريم خليل', '0599000010', 'general', 110000, 0, { projectId: pStudents });
  donation('يوسف حمدان', '0599000011', 'sadaqah', 50000, 0, {});
  donation('أبو سامر الحداد', '0599000001', 'sadaqah', 100000, 0, { projectId: pFamilies });

  // Pledges (one with an overdue period, one current).
  const pledge = (name: string, phone: string, category: string, amount: number,
    freq: string, start: string, periods: number, projectId: number | null) =>
    Number(db.prepare(`INSERT INTO pledges (fund_id, donor_name, donor_phone, phone_norm, category,
      amount_minor, frequency, start_date, periods, project_id) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(fundId, name, phone, normalizePhone(phone), category, amount, freq, start, periods, projectId)
      .lastInsertRowid);
  const pl1 = pledge('خالد منصور', '0599000003', 'sadaqah', 50000, 'monthly', d(2, 5), 12, pStudents);
  pledge('سارة عبد الله', '0599000004', 'zakat', 100000, 'monthly', d(0, 15), 6, pFamilies);
  pledge('', '', 'general', 20000, 'weekly', d(0, 1), 20, null);
  // Fulfill first period of pledge 1 with a linked donation.
  const fulDonation = donation('خالد منصور', '0599000003', 'sadaqah', 50000, 2, { projectId: pStudents });
  db.prepare(`INSERT INTO pledge_fulfillments (fund_id, pledge_id, period_index, donation_id, amount_minor, date)
    VALUES (?,?,0,?,?,?)`).run(fundId, pl1, fulDonation, 50000, d(2, 6));

  const expense = (
    title: string, expCat: string, source: string, amount: number, status: string,
    required: number, approvals: Array<{ name: string; date: string }>,
    projectId: number | null, ben: string, monthsAgo: number,
  ) => {
    const date = d(monthsAgo, 12);
    const id = Number(db.prepare(`INSERT INTO expenses (fund_id, title, expense_category,
      source_category, amount_minor, project_id, beneficiary_category, recorder_name, status,
      approvals_json, required_approvals, date, paid_date, receipt_note)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      fundId, title, expCat, source, amount, projectId, ben, 'أمين الصندوق (تجريبي)', status,
      JSON.stringify(approvals), required, date, status === 'paid' ? date : '',
      'فاتورة محفوظة لدى اللجنة (تجريبي)').lastInsertRowid);
    ledger('expense', {
      amount_minor: amount, date, expense_category: expCat, source_category: source, status, title,
    });
    return id;
  };

  expense('مساعدات شهرية لأسر متعففة', 'poor', 'zakat', 600000, 'paid', 2,
    [{ name: 'عضو لجنة أ', date: d(2, 11) }, { name: 'عضو لجنة ب', date: d(2, 11) }], pFamilies, 'poor_families', 2);
  expense('سداد دين أسرة', 'debtors', 'zakat', 250000, 'paid', 1,
    [{ name: 'عضو لجنة أ', date: d(1, 11) }], pFamilies, 'debtors', 1);
  expense('أقساط طلبة', 'education', 'zakat', 200000, 'approved', 1,
    [{ name: 'عضو لجنة ب', date: d(0, 11) }], pStudents, 'students', 0);
  expense('ترميم سقف المسجد', 'construction', 'general', 450000, 'pending', 1, [], pMosque, 'general_community', 0);
  expense('شراء منظومة صوت للمسجد', 'mosque_maintenance', 'sadaqah', 550000, 'pending', 2,
    [{ name: 'عضو لجنة أ', date: d(0, 11) }], pMosque, 'general_community', 0);
  expense('صيانة دورية من عائد الوقف', 'mosque_maintenance', 'waqf', 120000, 'paid', 1,
    [{ name: 'عضو لجنة أ', date: d(1, 11) }], pMosque, 'general_community', 1);
  expense('قرطاسية ومستلزمات مكتب', 'operations', 'general', 18000, 'approved', 0, [], null, 'general_community', 0);
  expense('طرود غذائية', 'needy', 'sadaqah', 150000, 'paid', 1,
    [{ name: 'عضو لجنة ب', date: d(1, 11) }], null, 'poor_families', 1);

  db.prepare('INSERT INTO audit_log (fund_id, action, detail) VALUES (?,?,?)')
    .run(fundId, 'seed', 'fictional demo fund seeded');
  db.prepare("INSERT INTO notifications (fund_id, channel, recipient, message) VALUES (?,'log','',?)")
    .run(fundId, 'صندوق تجريبي خيالي — كل الأسماء والأرقام وهمية للعرض فقط');
  return true;
}
