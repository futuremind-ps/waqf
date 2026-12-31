// Waqf pure domain engine — dependency-free (Node built-ins only).
// Money is always integer minor units (e.g. agorot / cents / halalas).
// Record-keeping only: nothing here moves, holds, or processes money.
import { createHash } from 'node:crypto';

export const DONATION_CATEGORIES = ['zakat', 'sadaqah', 'waqf', 'general'] as const;
export type DonationCategory = (typeof DONATION_CATEGORIES)[number];

export const EXPENSE_CATEGORIES = [
  'poor', 'needy', 'debtors', 'stranded', 'orphans', 'widows', 'medical_aid',
  'education', 'mosque_maintenance', 'construction', 'operations', 'events', 'other',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/** Default zakat-eligible expense categories (asnaf-inspired, configurable per fund). */
export const DEFAULT_ZAKAT_ELIGIBLE: string[] = [
  'poor', 'needy', 'debtors', 'stranded', 'orphans', 'widows', 'medical_aid', 'education',
];

export const BENEFICIARY_CATEGORIES = [
  'poor_families', 'orphans', 'widows', 'students', 'patients', 'debtors', 'elderly', 'general_community',
] as const;

export function isDonationCategory(v: string): v is DonationCategory {
  return (DONATION_CATEGORIES as readonly string[]).includes(v);
}
export function isExpenseCategory(v: string): v is ExpenseCategory {
  return (EXPENSE_CATEGORIES as readonly string[]).includes(v);
}
export function isZakatEligible(expenseCategory: string, eligible: string[] = DEFAULT_ZAKAT_ELIGIBLE): boolean {
  return eligible.includes(expenseCategory);
}

export interface RuleResult { ok: boolean; error?: string; warning?: string }

/** Restriction rule: zakat money may only fund zakat-eligible expense categories. */
export function validateExpenseSource(
  sourceCategory: string, expenseCategory: string, eligible: string[] = DEFAULT_ZAKAT_ELIGIBLE,
): RuleResult {
  if (!isDonationCategory(sourceCategory)) return { ok: false, error: 'فئة مصدر غير صالحة' };
  if (!isExpenseCategory(expenseCategory)) return { ok: false, error: 'فئة مصروف غير صالحة' };
  if (sourceCategory === 'zakat' && !isZakatEligible(expenseCategory, eligible)) {
    return { ok: false, error: 'أموال الزكاة لا تُصرف إلا على الفئات المستحقة للزكاة' };
  }
  return { ok: true };
}

/** A project may restrict which donation category it accepts. */
export function validateProjectCategory(donationCategory: string, projectRestriction: string): RuleResult {
  if (!projectRestriction || projectRestriction === 'any') return { ok: true };
  if (donationCategory !== projectRestriction) {
    return { ok: false, error: 'هذا المشروع يقبل فئة تبرع محددة فقط' };
  }
  return { ok: true };
}

// ---------- Category balances ----------
export interface DonationLike { category: string; amount_minor: number; voided?: number; is_principal?: number }
export interface ExpenseLike { source_category: string; amount_minor: number; status: string; voided?: number }
export interface CategoryBalance {
  category: DonationCategory; received_minor: number; spent_minor: number;
  committed_minor: number; balance_minor: number;
  principal_minor: number; non_principal_minor: number; principal_warning: boolean;
}

export function categoryBalances(donations: DonationLike[], expenses: ExpenseLike[]): CategoryBalance[] {
  return DONATION_CATEGORIES.map((category) => {
    let received = 0; let principal = 0;
    for (const d of donations) {
      if (d.category !== category || d.voided) continue;
      received += d.amount_minor;
      if (d.is_principal) principal += d.amount_minor;
    }
    let spent = 0; let committed = 0;
    for (const e of expenses) {
      if (e.source_category !== category || e.voided || e.status === 'rejected') continue;
      committed += e.amount_minor;
      if (e.status === 'approved' || e.status === 'paid') spent += e.amount_minor;
    }
    const nonPrincipal = received - principal;
    return {
      category, received_minor: received, spent_minor: spent, committed_minor: committed,
      balance_minor: received - spent, principal_minor: principal,
      non_principal_minor: nonPrincipal,
      // Waqf principal preservation: spending beyond non-principal (returns) is a warning.
      principal_warning: category === 'waqf' && spent > nonPrincipal && principal > 0,
    };
  });
}

/** Never-negative enforcement: committed (pending+approved+paid) may not exceed received. */
export function canCommitExpense(balance: CategoryBalance, amountMinor: number): RuleResult {
  if (amountMinor <= 0) return { ok: false, error: 'المبلغ يجب أن يكون أكبر من صفر' };
  if (balance.committed_minor + amountMinor > balance.received_minor) {
    return { ok: false, error: 'المبلغ يتجاوز رصيد هذه الفئة المتاح' };
  }
  if (balance.category === 'waqf'
    && balance.committed_minor + amountMinor > balance.non_principal_minor
    && balance.principal_minor > 0) {
    return { ok: true, warning: 'تنبيه: هذا المصروف يتجاوز عوائد الوقف ويمسّ أصل الوقف (الرأسمال المحفوظ)' };
  }
  return { ok: true };
}

// ---------- Project funding & allocation splits ----------
export interface ProjectProgress { goal_minor: number; allocated_minor: number; remaining_minor: number; pct: number; funded: boolean }
export function projectProgress(goalMinor: number, allocatedMinor: number): ProjectProgress {
  const pct = goalMinor > 0 ? Math.min(100, Math.round((allocatedMinor / goalMinor) * 1000) / 10) : 0;
  return {
    goal_minor: goalMinor, allocated_minor: allocatedMinor,
    remaining_minor: Math.max(0, goalMinor - allocatedMinor), pct,
    funded: goalMinor > 0 && allocatedMinor >= goalMinor,
  };
}

export interface Split { project_id: number; amount_minor: number }
export function validateAllocationSplit(amountMinor: number, splits: Split[]): RuleResult {
  if (amountMinor <= 0) return { ok: false, error: 'مبلغ التبرع يجب أن يكون أكبر من صفر' };
  if (!splits.length) return { ok: true }; // fully unallocated is allowed
  const seen = new Set<number>();
  let sum = 0;
  for (const s of splits) {
    if (!Number.isInteger(s.amount_minor) || s.amount_minor <= 0) {
      return { ok: false, error: 'كل تخصيص يجب أن يكون مبلغًا موجبًا' };
    }
    if (seen.has(s.project_id)) return { ok: false, error: 'مشروع مكرر في التخصيص' };
    seen.add(s.project_id);
    sum += s.amount_minor;
  }
  if (sum !== amountMinor) return { ok: false, error: 'مجموع التخصيصات يجب أن يساوي مبلغ التبرع تمامًا' };
  return { ok: true };
}

// ---------- Recurring pledges ----------
export type Frequency = 'monthly' | 'weekly';
export interface PledgePeriod { index: number; due_date: string; amount_minor: number }
export interface FulfillmentLike { period_index: number; amount_minor: number }

function daysInMonth(y: number, m0: number): number { return new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate(); }
function fmt(y: number, m0: number, d: number): string {
  return `${y}-${String(m0 + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Schedule generation with month-end clamp (Jan 31 -> Feb 28/29 -> Mar 31). */
export function pledgeSchedule(startDate: string, frequency: Frequency, periods: number, amountMinor: number): PledgePeriod[] {
  const [y, m, d] = startDate.split('-').map(Number);
  const out: PledgePeriod[] = [];
  for (let i = 0; i < periods; i++) {
    if (frequency === 'weekly') {
      const dt = new Date(Date.UTC(y, m - 1, d + i * 7));
      out.push({ index: i, due_date: fmt(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()), amount_minor: amountMinor });
    } else {
      const totalMonths = (m - 1) + i;
      const yy = y + Math.floor(totalMonths / 12);
      const mm = totalMonths % 12;
      out.push({ index: i, due_date: fmt(yy, mm, Math.min(d, daysInMonth(yy, mm))), amount_minor: amountMinor });
    }
  }
  return out;
}

export interface PledgeStatus {
  periods: Array<PledgePeriod & { paid_minor: number; state: 'paid' | 'partial' | 'due' | 'overdue' | 'upcoming' }>;
  total_minor: number; paid_minor: number; remaining_minor: number;
  completion_pct: number; overdue_count: number; due_count: number; completed: boolean;
}
export function pledgeStatus(schedule: PledgePeriod[], fulfillments: FulfillmentLike[], today: string): PledgeStatus {
  const paidBy = new Map<number, number>();
  for (const f of fulfillments) paidBy.set(f.period_index, (paidBy.get(f.period_index) || 0) + f.amount_minor);
  let total = 0; let paid = 0; let overdue = 0; let due = 0;
  const periods = schedule.map((p) => {
    total += p.amount_minor;
    const pp = Math.min(p.amount_minor, paidBy.get(p.index) || 0);
    paid += pp;
    let state: PledgeStatus['periods'][number]['state'];
    if (pp >= p.amount_minor) state = 'paid';
    else if (p.due_date < today) { state = 'overdue'; overdue++; }
    else if (p.due_date === today) { state = 'due'; due++; }
    else state = pp > 0 ? 'partial' : 'upcoming';
    if (pp > 0 && pp < p.amount_minor && state !== 'overdue' && state !== 'due') state = 'partial';
    return { ...p, paid_minor: pp, state };
  });
  return {
    periods, total_minor: total, paid_minor: paid, remaining_minor: total - paid,
    completion_pct: total > 0 ? Math.round((paid / total) * 1000) / 10 : 0,
    overdue_count: overdue, due_count: due, completed: total > 0 && paid >= total,
  };
}

/** Match a payment to the earliest unpaid periods first. Returns per-period amounts. */
export function matchFulfillment(schedule: PledgePeriod[], fulfillments: FulfillmentLike[], paymentMinor: number): FulfillmentLike[] {
  if (paymentMinor <= 0) return [];
  const paidBy = new Map<number, number>();
  for (const f of fulfillments) paidBy.set(f.period_index, (paidBy.get(f.period_index) || 0) + f.amount_minor);
  let left = paymentMinor;
  const out: FulfillmentLike[] = [];
  for (const p of schedule) {
    if (left <= 0) break;
    const owed = p.amount_minor - (paidBy.get(p.index) || 0);
    if (owed <= 0) continue;
    const take = Math.min(owed, left);
    out.push({ period_index: p.index, amount_minor: take });
    left -= take;
  }
  return out; // any excess beyond the pledge total is left unmatched (caller may reject)
}

// ---------- Expense approval workflow ----------
export type ExpenseStatus = 'pending' | 'approved' | 'rejected' | 'paid';
export interface Approval { name: string; date: string }

/** <= small: 0 (auto-approved), <= medium: 1 approver, above: 2 distinct approvers. */
export function requiredApprovals(amountMinor: number, smallThresholdMinor: number, mediumThresholdMinor: number): number {
  if (amountMinor <= smallThresholdMinor) return 0;
  if (amountMinor <= mediumThresholdMinor) return 1;
  return 2;
}
export function initialExpenseStatus(required: number): ExpenseStatus {
  return required === 0 ? 'approved' : 'pending';
}

export interface TransitionResult { ok: boolean; error?: string; status?: ExpenseStatus; approvals?: Approval[] }
const normName = (s: string) => normalizeArabic(s || '');
export function expenseTransition(
  status: ExpenseStatus, action: 'approve' | 'reject' | 'pay',
  actorName: string, recorderName: string, approvals: Approval[], required: number, date: string,
): TransitionResult {
  const actor = (actorName || '').trim();
  if (action === 'pay') {
    if (status !== 'approved') return { ok: false, error: 'لا يمكن دفع مصروف غير معتمد' };
    return { ok: true, status: 'paid', approvals };
  }
  if (status !== 'pending') return { ok: false, error: 'المصروف ليس بانتظار الاعتماد' };
  if (!actor) return { ok: false, error: 'اسم المعتمِد مطلوب' };
  if (normName(actor) === normName(recorderName)) {
    return { ok: false, error: 'لا يمكن لمسجّل المصروف اعتماد مصروفه بنفسه' };
  }
  if (action === 'reject') return { ok: true, status: 'rejected', approvals };
  if (approvals.some((a) => normName(a.name) === normName(actor))) {
    return { ok: false, error: 'هذا المعتمِد اعتمد مسبقًا — يلزم معتمِد آخر مختلف' };
  }
  const next = [...approvals, { name: actor, date }];
  return { ok: true, status: next.length >= required ? 'approved' : 'pending', approvals: next };
}

// ---------- Public ledger hash chain ----------
export interface LedgerEntry { seq: number; type: string; payload: string; prev_hash: string; hash: string }
export const GENESIS_HASH = '0'.repeat(64);
export function canonicalPayload(obj: Record<string, unknown>): string {
  const keys = Object.keys(obj).sort();
  return JSON.stringify(Object.fromEntries(keys.map((k) => [k, obj[k]])));
}
export function computeHash(prevHash: string, seq: number, type: string, payload: string): string {
  return createHash('sha256').update(`${prevHash}|${seq}|${type}|${payload}`).digest('hex');
}
export function appendLedgerEntry(chain: LedgerEntry[], type: string, payloadObj: Record<string, unknown>): LedgerEntry {
  const last = chain[chain.length - 1];
  const seq = last ? last.seq + 1 : 1;
  const prev = last ? last.hash : GENESIS_HASH;
  const payload = canonicalPayload(payloadObj);
  return { seq, type, payload, prev_hash: prev, hash: computeHash(prev, seq, type, payload) };
}
export function verifyChain(chain: LedgerEntry[]): { valid: boolean; entries: number; broken_at?: number } {
  let prev = GENESIS_HASH;
  for (let i = 0; i < chain.length; i++) {
    const e = chain[i];
    if (e.seq !== i + 1 || e.prev_hash !== prev || e.hash !== computeHash(e.prev_hash, e.seq, e.type, e.payload)) {
      return { valid: false, entries: chain.length, broken_at: e.seq };
    }
    prev = e.hash;
  }
  return { valid: true, entries: chain.length };
}

// ---------- Donor anonymity masking ----------
export type DonorDisplay = 'initials' | 'full';
export function maskDonor(name: string, anonymous: boolean | number, mode: DonorDisplay = 'initials'): string {
  const clean = (name || '').trim();
  if (anonymous || !clean) return 'فاعل خير';
  if (mode === 'full') return clean;
  return clean.split(/\s+/).map((w) => `${[...w][0]}.`).join(' ');
}

// ---------- Zakat calculator helper (estimate only — not a fatwa) ----------
export const GOLD_NISAB_GRAMS = 85;
export const SILVER_NISAB_GRAMS = 595;
export interface ZakatInput {
  cash_minor?: number; trade_goods_minor?: number; other_assets_minor?: number;
  gold_grams?: number; gold_price_per_gram_minor?: number;
  silver_grams?: number; silver_price_per_gram_minor?: number;
  debts_minor?: number; nisab_basis?: 'gold' | 'silver';
}
export interface ZakatResult {
  assets_minor: number; debts_minor: number; net_minor: number;
  nisab_minor: number; nisab_basis: 'gold' | 'silver'; above_nisab: boolean;
  zakat_minor: number; rate_pct: 2.5; disclaimer: string;
}
export const ZAKAT_DISCLAIMER = 'حاسبة تقديرية مساعدة فقط — ليست فتوى ولا استشارة مالية. راجع أهل العلم الموثوقين لحالتك، وتأكد من مرور الحول (سنة قمرية) على المال.';
export function zakatCalc(input: ZakatInput): ZakatResult {
  const basis = input.nisab_basis === 'silver' ? 'silver' : 'gold';
  const goldValue = Math.round((input.gold_grams || 0) * (input.gold_price_per_gram_minor || 0));
  const silverValue = Math.round((input.silver_grams || 0) * (input.silver_price_per_gram_minor || 0));
  const assets = (input.cash_minor || 0) + (input.trade_goods_minor || 0)
    + (input.other_assets_minor || 0) + goldValue + silverValue;
  const debts = Math.max(0, input.debts_minor || 0);
  const net = Math.max(0, assets - debts);
  const nisab = basis === 'gold'
    ? Math.round(GOLD_NISAB_GRAMS * (input.gold_price_per_gram_minor || 0))
    : Math.round(SILVER_NISAB_GRAMS * (input.silver_price_per_gram_minor || 0));
  const above = nisab > 0 && net >= nisab;
  return {
    assets_minor: assets, debts_minor: debts, net_minor: net,
    nisab_minor: nisab, nisab_basis: basis, above_nisab: above,
    zakat_minor: above ? Math.round(net * 0.025) : 0, rate_pct: 2.5,
    disclaimer: ZAKAT_DISCLAIMER,
  };
}

// ---------- Reporting aggregation ----------
export interface ReportDonation extends DonationLike { date: string }
export interface ReportExpense extends ExpenseLike { date: string; expense_category?: string; project_id?: number | null }
export function aggregateReport(donations: ReportDonation[], expenses: ReportExpense[], year?: number) {
  const inYear = (d: string) => !year || d.startsWith(String(year));
  const dons = donations.filter((d) => !d.voided && inYear(d.date));
  const exps = expenses.filter((e) => !e.voided && e.status !== 'rejected' && inYear(e.date));
  const paidExps = exps.filter((e) => e.status === 'approved' || e.status === 'paid');
  const byCategory: Record<string, { received_minor: number; spent_minor: number }> = {};
  for (const c of DONATION_CATEGORIES) byCategory[c] = { received_minor: 0, spent_minor: 0 };
  for (const d of dons) if (byCategory[d.category]) byCategory[d.category].received_minor += d.amount_minor;
  for (const e of paidExps) if (byCategory[e.source_category]) byCategory[e.source_category].spent_minor += e.amount_minor;
  const byMonth: Record<string, { in_minor: number; out_minor: number }> = {};
  const month = (d: string) => d.slice(0, 7);
  for (const d of dons) { const m = month(d.date); byMonth[m] = byMonth[m] || { in_minor: 0, out_minor: 0 }; byMonth[m].in_minor += d.amount_minor; }
  for (const e of paidExps) { const m = month(e.date); byMonth[m] = byMonth[m] || { in_minor: 0, out_minor: 0 }; byMonth[m].out_minor += e.amount_minor; }
  const byProject: Record<string, number> = {};
  for (const e of paidExps) if (e.project_id) byProject[String(e.project_id)] = (byProject[String(e.project_id)] || 0) + e.amount_minor;
  const totalIn = dons.reduce((s, d) => s + d.amount_minor, 0);
  const totalOut = paidExps.reduce((s, e) => s + e.amount_minor, 0);
  const topProjects = Object.entries(byProject)
    .map(([project_id, spent_minor]) => ({ project_id: Number(project_id), spent_minor }))
    .sort((a, b) => b.spent_minor - a.spent_minor).slice(0, 5);
  return {
    year: year || null, total_in_minor: totalIn, total_out_minor: totalOut,
    balance_minor: totalIn - totalOut,
    expense_ratio_pct: totalIn > 0 ? Math.round((totalOut / totalIn) * 1000) / 10 : 0,
    donations_count: dons.length, expenses_count: paidExps.length,
    by_category: byCategory,
    by_month: Object.entries(byMonth).sort(([a], [b]) => a.localeCompare(b))
      .map(([m, v]) => ({ month: m, ...v })),
    top_projects: topProjects,
  };
}

/** Anonymized beneficiary counts — counts and amounts only, never personal data. */
export function beneficiarySummary(expenses: Array<ExpenseLike & { beneficiary_category?: string }>) {
  const map: Record<string, { count: number; total_minor: number }> = {};
  for (const e of expenses) {
    if (e.voided || e.status === 'rejected' || !(e.status === 'approved' || e.status === 'paid')) continue;
    const k = e.beneficiary_category || 'general_community';
    map[k] = map[k] || { count: 0, total_minor: 0 };
    map[k].count++; map[k].total_minor += e.amount_minor;
  }
  return Object.entries(map).map(([category, v]) => ({ category, ...v }))
    .sort((a, b) => b.total_minor - a.total_minor);
}

// ---------- Normalization, phone, CSV ----------
export function normalizeArabic(s: string): string {
  return (s || '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/[إأآا]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}
export function normalizePhone(s: string): string {
  let d = (s || '').replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/[^\d+]/g, '');
  if (d.startsWith('00970')) d = `+970${d.slice(5)}`;
  else if (d.startsWith('970') && d.length >= 12) d = `+${d}`;
  else if (d.startsWith('0')) d = `+970${d.slice(1)}`;
  else if (d && !d.startsWith('+')) d = `+970${d}`;
  return d;
}
export function slugify(s: string): string {
  return normalizeArabic(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'fund';
}
export function toCsv(headers: string[], rows: Array<Array<string | number>>): string {
  const esc = (v: string | number) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `\uFEFF${[headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n')}\r\n`;
}
export function formatMinor(minor: number): string {
  return (minor / 100).toFixed(2);
}
export const DISCLAIMER = 'وقف نظام سجلّات وشفافية فقط: لا يعالج مدفوعات، ولا يحتفظ بأموال، ولا يحوّلها. التبرعات والمصروفات تتم خارج النظام وتُسجَّل فيه للتوثيق والشفافية.';
