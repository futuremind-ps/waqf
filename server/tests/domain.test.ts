import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateReport, appendLedgerEntry, beneficiarySummary, canCommitExpense,
  categoryBalances, expenseTransition, initialExpenseStatus, isZakatEligible,
  maskDonor, matchFulfillment, normalizeArabic, normalizePhone, pledgeSchedule,
  pledgeStatus, projectProgress, requiredApprovals, slugify, toCsv,
  validateAllocationSplit, validateExpenseSource, validateProjectCategory,
  verifyChain, zakatCalc,
} from '../src/domain.ts';
import type { LedgerEntry } from '../src/domain.ts';

test('zakat source only funds eligible expense categories', () => {
  assert.equal(validateExpenseSource('zakat', 'poor').ok, true);
  assert.equal(validateExpenseSource('zakat', 'debtors').ok, true);
  assert.equal(validateExpenseSource('zakat', 'construction').ok, false);
  assert.equal(validateExpenseSource('zakat', 'operations').ok, false);
});
test('non-zakat sources are unrestricted by eligibility', () => {
  assert.equal(validateExpenseSource('sadaqah', 'construction').ok, true);
  assert.equal(validateExpenseSource('general', 'operations').ok, true);
  assert.equal(validateExpenseSource('waqf', 'mosque_maintenance').ok, true);
});
test('custom zakat-eligible list is honored', () => {
  assert.equal(isZakatEligible('education', ['poor']), false);
  assert.equal(validateExpenseSource('zakat', 'education', ['poor', 'education']).ok, true);
  assert.equal(validateExpenseSource('bogus', 'poor').ok, false);
});
test('project category restriction', () => {
  assert.equal(validateProjectCategory('zakat', 'zakat').ok, true);
  assert.equal(validateProjectCategory('sadaqah', 'zakat').ok, false);
  assert.equal(validateProjectCategory('sadaqah', 'any').ok, true);
});
test('category balances: received - spent, pending committed not spent', () => {
  const b = categoryBalances(
    [{ category: 'zakat', amount_minor: 100000 }, { category: 'zakat', amount_minor: 50000, voided: 1 }],
    [
      { source_category: 'zakat', amount_minor: 30000, status: 'paid' },
      { source_category: 'zakat', amount_minor: 20000, status: 'pending' },
      { source_category: 'zakat', amount_minor: 99999, status: 'rejected' },
    ],
  ).find((x) => x.category === 'zakat')!;
  assert.equal(b.received_minor, 100000);
  assert.equal(b.spent_minor, 30000);
  assert.equal(b.committed_minor, 50000);
  assert.equal(b.balance_minor, 70000);
});
test('never-negative enforcement on commit', () => {
  const b = categoryBalances([{ category: 'general', amount_minor: 10000 }], [])
    .find((x) => x.category === 'general')!;
  assert.equal(canCommitExpense(b, 10000).ok, true);
  assert.equal(canCommitExpense(b, 10001).ok, false);
  assert.equal(canCommitExpense(b, 0).ok, false);
});
test('waqf principal preservation warning', () => {
  const b = categoryBalances(
    [
      { category: 'waqf', amount_minor: 1000000, is_principal: 1 },
      { category: 'waqf', amount_minor: 50000, is_principal: 0 },
    ],
    [{ source_category: 'waqf', amount_minor: 60000, status: 'paid' }],
  ).find((x) => x.category === 'waqf')!;
  assert.equal(b.principal_minor, 1000000);
  assert.equal(b.non_principal_minor, 50000);
  assert.equal(b.principal_warning, true);
  const r = canCommitExpense(b, 1000);
  assert.equal(r.ok, true);
  assert.ok(r.warning);
});
test('project progress pct and remaining', () => {
  const p = projectProgress(200000, 50000);
  assert.equal(p.pct, 25);
  assert.equal(p.remaining_minor, 150000);
  assert.equal(p.funded, false);
  assert.equal(projectProgress(100, 150).pct, 100);
  assert.equal(projectProgress(0, 10).pct, 0);
});
test('allocation split must sum exactly to donation', () => {
  assert.equal(validateAllocationSplit(1000, [{ project_id: 1, amount_minor: 600 }, { project_id: 2, amount_minor: 400 }]).ok, true);
  assert.equal(validateAllocationSplit(1000, [{ project_id: 1, amount_minor: 600 }]).ok, false);
  assert.equal(validateAllocationSplit(1000, []).ok, true);
});
test('allocation split rejects duplicates and non-positive', () => {
  assert.equal(validateAllocationSplit(1000, [{ project_id: 1, amount_minor: 500 }, { project_id: 1, amount_minor: 500 }]).ok, false);
  assert.equal(validateAllocationSplit(1000, [{ project_id: 1, amount_minor: 0 }, { project_id: 2, amount_minor: 1000 }]).ok, false);
});
test('monthly pledge schedule clamps month end', () => {
  const s = pledgeSchedule('2026-01-31', 'monthly', 4, 1000);
  assert.deepEqual(s.map((p) => p.due_date), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
});
test('weekly pledge schedule steps 7 days across months', () => {
  const s = pledgeSchedule('2026-01-26', 'weekly', 3, 500);
  assert.deepEqual(s.map((p) => p.due_date), ['2026-01-26', '2026-02-02', '2026-02-09']);
});
test('pledge status: overdue, due, completion pct', () => {
  const s = pledgeSchedule('2026-01-01', 'monthly', 4, 10000);
  const st = pledgeStatus(s, [{ period_index: 0, amount_minor: 10000 }], '2026-03-01');
  assert.equal(st.periods[0].state, 'paid');
  assert.equal(st.periods[1].state, 'overdue');
  assert.equal(st.periods[2].state, 'due');
  assert.equal(st.completion_pct, 25);
  assert.equal(st.overdue_count, 1);
  assert.equal(st.completed, false);
});
test('pledge partial payment state', () => {
  const s = pledgeSchedule('2026-06-01', 'monthly', 2, 10000);
  const st = pledgeStatus(s, [{ period_index: 0, amount_minor: 4000 }], '2026-05-01');
  assert.equal(st.periods[0].state, 'partial');
  assert.equal(st.paid_minor, 4000);
});
test('fulfillment matching fills earliest periods first', () => {
  const s = pledgeSchedule('2026-01-01', 'monthly', 3, 10000);
  const m = matchFulfillment(s, [{ period_index: 0, amount_minor: 10000 }, { period_index: 1, amount_minor: 3000 }], 12000);
  assert.deepEqual(m, [{ period_index: 1, amount_minor: 7000 }, { period_index: 2, amount_minor: 5000 }]);
});
test('fulfillment matching caps at pledge total', () => {
  const s = pledgeSchedule('2026-01-01', 'monthly', 1, 10000);
  assert.deepEqual(matchFulfillment(s, [], 99999), [{ period_index: 0, amount_minor: 10000 }]);
  assert.deepEqual(matchFulfillment(s, [], 0), []);
});
test('approval thresholds: small auto, medium 1, large 2', () => {
  assert.equal(requiredApprovals(50000, 50000, 500000), 0);
  assert.equal(requiredApprovals(50001, 50000, 500000), 1);
  assert.equal(requiredApprovals(500000, 50000, 500000), 1);
  assert.equal(requiredApprovals(500001, 50000, 500000), 2);
  assert.equal(initialExpenseStatus(0), 'approved');
  assert.equal(initialExpenseStatus(2), 'pending');
});
test('expense approval flow: two distinct approvers for large', () => {
  const r1 = expenseTransition('pending', 'approve', 'ليلى', 'أمين الصندوق', [], 2, '2026-01-01');
  assert.equal(r1.ok, true); assert.equal(r1.status, 'pending');
  const r2 = expenseTransition('pending', 'approve', 'عمر', 'أمين الصندوق', r1.approvals!, 2, '2026-01-02');
  assert.equal(r2.status, 'approved');
});
test('self-approval is rejected (normalized names)', () => {
  assert.equal(expenseTransition('pending', 'approve', 'أمين الصندوق', 'امين الصندوق', [], 1, '2026-01-01').ok, false);
  assert.equal(expenseTransition('pending', 'reject', 'أمين الصندوق', 'أمين الصندوق', [], 1, '2026-01-01').ok, false);
});
test('duplicate approver is rejected', () => {
  const r = expenseTransition('pending', 'approve', 'ليلى', 'أمين', [{ name: 'ليلى', date: '2026-01-01' }], 2, '2026-01-02');
  assert.equal(r.ok, false);
});
test('expense state machine: pay only approved, reject pending', () => {
  assert.equal(expenseTransition('pending', 'pay', 'x', 'y', [], 1, '2026-01-01').ok, false);
  assert.equal(expenseTransition('approved', 'pay', 'x', 'y', [], 1, '2026-01-01').status, 'paid');
  assert.equal(expenseTransition('pending', 'reject', 'ليلى', 'أمين', [], 1, '2026-01-01').status, 'rejected');
  assert.equal(expenseTransition('paid', 'approve', 'ليلى', 'أمين', [], 1, '2026-01-01').ok, false);
});
test('hash chain verifies intact chain', () => {
  const chain: LedgerEntry[] = [];
  chain.push(appendLedgerEntry(chain, 'donation', { amount_minor: 100, donor: 'فاعل خير' }));
  chain.push(appendLedgerEntry(chain, 'expense', { amount_minor: 40, title: 'x' }));
  chain.push(appendLedgerEntry(chain, 'donation', { amount_minor: 50 }));
  const v = verifyChain(chain);
  assert.equal(v.valid, true); assert.equal(v.entries, 3);
  assert.equal(chain[0].prev_hash, '0'.repeat(64));
  assert.equal(chain[1].prev_hash, chain[0].hash);
});
test('hash chain detects tampering', () => {
  const chain: LedgerEntry[] = [];
  chain.push(appendLedgerEntry(chain, 'donation', { amount_minor: 100 }));
  chain.push(appendLedgerEntry(chain, 'expense', { amount_minor: 40 }));
  const tampered = chain.map((e) => ({ ...e }));
  tampered[0].payload = tampered[0].payload.replace('100', '999');
  const v = verifyChain(tampered);
  assert.equal(v.valid, false); assert.equal(v.broken_at, 1);
});
test('hash chain detects reordering / broken link', () => {
  const chain: LedgerEntry[] = [];
  chain.push(appendLedgerEntry(chain, 'donation', { a: 1 }));
  chain.push(appendLedgerEntry(chain, 'donation', { a: 2 }));
  assert.equal(verifyChain([chain[1], chain[0]]).valid, false);
  assert.equal(verifyChain([]).valid, true);
});
test('donor masking: anonymous and initials', () => {
  assert.equal(maskDonor('أبو سامر الحداد', true), 'فاعل خير');
  assert.equal(maskDonor('', false), 'فاعل خير');
  assert.equal(maskDonor('أبو سامر الحداد', false, 'initials'), 'أ. س. ا.');
  assert.equal(maskDonor('أبو سامر', false, 'full'), 'أبو سامر');
});
test('zakat calc: 2.5% above gold nisab', () => {
  const r = zakatCalc({ cash_minor: 10000000, gold_price_per_gram_minor: 20000, nisab_basis: 'gold' });
  assert.equal(r.nisab_minor, 85 * 20000);
  assert.equal(r.above_nisab, true);
  assert.equal(r.zakat_minor, 250000);
  assert.ok(r.disclaimer.includes('ليست فتوى'));
});
test('zakat calc: below nisab pays nothing', () => {
  const r = zakatCalc({ cash_minor: 100000, gold_price_per_gram_minor: 20000 });
  assert.equal(r.above_nisab, false);
  assert.equal(r.zakat_minor, 0);
});
test('zakat calc: silver nisab 595g and gold holdings valued', () => {
  const r = zakatCalc({
    silver_grams: 1000, silver_price_per_gram_minor: 300,
    gold_grams: 10, gold_price_per_gram_minor: 20000, nisab_basis: 'silver',
  });
  assert.equal(r.nisab_minor, 595 * 300);
  assert.equal(r.assets_minor, 300000 + 200000);
  assert.equal(r.above_nisab, true);
});
test('zakat calc: debts deducted before nisab check', () => {
  const r = zakatCalc({ cash_minor: 2000000, debts_minor: 1900000, gold_price_per_gram_minor: 20000 });
  assert.equal(r.net_minor, 100000);
  assert.equal(r.above_nisab, false);
  const r2 = zakatCalc({ cash_minor: 10000000, debts_minor: 2000000, trade_goods_minor: 1000000, gold_price_per_gram_minor: 20000 });
  assert.equal(r2.net_minor, 9000000);
  assert.equal(r2.zakat_minor, 225000);
});
test('report aggregation by category/month/project and ratio', () => {
  const r = aggregateReport(
    [
      { category: 'zakat', amount_minor: 100000, date: '2026-01-05' },
      { category: 'sadaqah', amount_minor: 50000, date: '2026-02-05' },
      { category: 'zakat', amount_minor: 999, date: '2025-01-05' },
    ],
    [
      { source_category: 'zakat', amount_minor: 40000, status: 'paid', date: '2026-01-20', project_id: 7 },
      { source_category: 'sadaqah', amount_minor: 10000, status: 'pending', date: '2026-02-20', project_id: 7 },
    ],
    2026,
  );
  assert.equal(r.total_in_minor, 150000);
  assert.equal(r.total_out_minor, 40000);
  assert.equal(r.expense_ratio_pct, 26.7);
  assert.equal(r.by_category.zakat.received_minor, 100000);
  assert.equal(r.by_month.length, 2);
  assert.deepEqual(r.top_projects, [{ project_id: 7, spent_minor: 40000 }]);
});
test('beneficiary summary is anonymized counts only', () => {
  const s = beneficiarySummary([
    { source_category: 'zakat', amount_minor: 100, status: 'paid', beneficiary_category: 'orphans' },
    { source_category: 'zakat', amount_minor: 200, status: 'approved', beneficiary_category: 'orphans' },
    { source_category: 'zakat', amount_minor: 999, status: 'pending', beneficiary_category: 'orphans' },
  ]);
  assert.deepEqual(s, [{ category: 'orphans', count: 2, total_minor: 300 }]);
});
test('arabic normalization folds variants and digits', () => {
  assert.equal(normalizeArabic('إبراهيم الأسرة ١٢٣'), 'ابراهيم الاسره 123');
  assert.equal(normalizeArabic('موسى'), 'موسي');
  assert.equal(normalizeArabic('  أَحْمَد  '), 'احمد');
});
test('phone normalization to +970', () => {
  assert.equal(normalizePhone('0599-123-456'), '+970599123456');
  assert.equal(normalizePhone('00970599123456'), '+970599123456');
  assert.equal(normalizePhone('+970 599 123 456'), '+970599123456');
  assert.equal(normalizePhone('٠٥٩٩١٢٣٤٥٦'), '+970599123456');
});
test('CSV has UTF-8 BOM and escapes quotes', () => {
  const csv = toCsv(['الاسم', 'المبلغ'], [['أبو "سامر"', 100]]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.ok(csv.includes('"أبو ""سامر"""'));
  assert.equal(slugify('Waqf Demo!'), 'waqf-demo');
});
