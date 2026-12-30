import { describe, it, expect } from 'vitest';
import { categoryChartData, classifyTransaction, expenseShares, spentByCategory } from '@/lib/transactionMath';
import { buildDayLedger } from '@/lib/dayLedger';
import { buildBudgetIndex, chargesFor, type BudgetDef } from '@/lib/budgetMath';
import { keysSplitSince } from '@/lib/reviewStaleness';
import { computeEntityTotals } from '@/lib/entityTotals';
import { categoryShares, groupParts, type TransactionPart } from '@/lib/splitMath';
import type { TransactionWithCategory } from '@/types/database';

const FOOD = 'cat-food';
const GROCERY = 'cat-grocery';
const HOME = 'cat-home';
const TRAVEL = 'cat-travel';

const txn = (id: string, day: string, amount: number, over: Record<string, unknown> = {}) =>
  ({
    id,
    amount,
    transacted_at: `${day}T10:00:00`,
    direction: 'debit',
    is_expense: true,
    is_income: false,
    category_id: GROCERY,
    group_id: null,
    cashback_month: null,
    merchant: null,
    notes: null,
    bank_name: null,
    account_last4: null,
    ...over,
  }) as unknown as TransactionWithCategory;

const part = (
  transaction_id: string,
  position: number,
  label: string,
  category_id: string | null,
  amount: number,
  over: Partial<TransactionPart> = {},
): TransactionPart => ({
  id: `${transaction_id}-${position}`,
  transaction_id,
  position,
  label,
  category_id,
  amount,
  amount_entered: true,
  ...over,
});

/** A split order, a split order with a refund on it, a split order inside a
 *  group, parts that all sit in one category, parts on a credit, and plain rows. */
const TXNS = [
  txn('order', '2026-09-03', 840),
  txn('refunded', '2026-09-04', 1000, { category_id: HOME }),
  txn('trip-order', '2026-09-05', 500, { category_id: TRAVEL, group_id: 'g-trip' }),
  txn('same', '2026-09-06', 300, { category_id: HOME }),
  txn('lunch', '2026-09-03', 320.5, { category_id: FOOD }),
  txn('loose', '2026-09-07', 75.25, { category_id: null }),
  txn('salary', '2026-09-01', 90000, { direction: 'credit', is_expense: false, is_income: true, category_id: FOOD }),
  txn('gone', '2026-09-08', 200, { category_id: FOOD }),
  txn('dup', '2026-09-09', 840),
];
const PARTS = groupParts([
  part('order', 1, 'milk', GROCERY, 520),
  part('order', 2, 'chips', FOOD, 60),
  part('order', 3, 'detergent', GROCERY, 260),
  part('refunded', 1, 'mop', HOME, 800),
  part('refunded', 2, 'snacks', FOOD, 200),
  part('trip-order', 1, 'water', GROCERY, 100),
  part('trip-order', 2, 'dinner', FOOD, 400),
  part('same', 1, 'soap', HOME, 100),
  part('same', 2, 'bucket', HOME, 200),
  part('salary', 1, 'a', GROCERY, 45000),
  part('salary', 2, 'b', HOME, 45000),
  part('gone', 1, 'x', FOOD, 100),
  part('gone', 2, 'y', HOME, 100),
  part('dup', 1, 'x', FOOD, 420),
  part('dup', 2, 'y', HOME, 420),
]);
const refundTotals = { refunded: 300, gone: 200 };
const refundAllocations = {};
const duplicateExcludeIds = new Set(['dup']);
const ctx = { refundTotals, refundAllocations, duplicateExcludeIds, partsByTxn: PARTS };

const EXPECTED = {
  [GROCERY]: 780 + 100,
  [FOOD]: 60 + 140 + 400 + 320.5,
  [HOME]: 560 + 300,
  uncategorized: 75.25,
};
const paise = (r: Record<string, number>) =>
  Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round(v * 100)]).filter(([, v]) => v !== 0));

describe('a split transaction, read by every screen', () => {
  it('Home and Insights: each share lands in its own category', () => {
    const byCategory = spentByCategory(TXNS, refundTotals, duplicateExcludeIds, PARTS);
    expect(paise(byCategory)).toEqual(paise(EXPECTED));
  });

  it('the split changes no total: categories still add up to what was spent', () => {
    const split = spentByCategory(TXNS, refundTotals, duplicateExcludeIds, PARTS);
    const whole = spentByCategory(TXNS, refundTotals, duplicateExcludeIds, {});
    const sum = (r: Record<string, number>) => Object.values(r).reduce((s, v) => s + Math.round(v * 100), 0);
    expect(sum(split)).toBe(sum(whole));
    expect(sum(split)).toBe(Math.round((840 + 700 + 500 + 300 + 320.5 + 75.25) * 100));
  });

  it('with no parts every figure is what it was before splits existed', () => {
    expect(paise(spentByCategory(TXNS, refundTotals, duplicateExcludeIds, {}))).toEqual(
      paise({ [GROCERY]: 840, [HOME]: 700 + 300, [TRAVEL]: 500, [FOOD]: 320.5, uncategorized: 75.25 }),
    );
  });

  it('the day ledger, the Categories page and the donut agree with Home', () => {
    const real = TXNS.filter((t) => classifyTransaction(t as never, ctx) === 'real');
    const days = buildDayLedger(real, {
      categoryName: (id) => id,
      categoryColor: () => undefined,
      ...ctx,
    });
    const fromDays: Record<string, number> = {};
    for (const d of days) for (const s of d.segments) fromDays[s.categoryId] = (fromDays[s.categoryId] ?? 0) + s.value;
    expect(paise(fromDays)).toEqual(paise(EXPECTED));

    const totals = computeEntityTotals(TXNS, ctx);
    const fromEntities = Object.fromEntries(Object.entries(totals.byCategory).map(([k, v]) => [k, v.spent]));
    const { uncategorized: _none, ...categorised } = EXPECTED;
    expect(paise(fromEntities)).toEqual(paise(categorised));

    const donut = categoryChartData(
      TXNS,
      refundTotals,
      duplicateExcludeIds,
      [GROCERY, FOOD, HOME].map((id) => ({ id, name: id, color: '#000', icon: 'x' })),
      PARTS,
      Infinity,
    );
    expect(paise(Object.fromEntries(donut.map((s) => [s.name === 'Uncategorized' ? 'uncategorized' : s.name, s.value])))).toEqual(
      paise(EXPECTED),
    );
  });

  it('a day shows a split order as a segment per category, and the day total once', () => {
    const real = TXNS.filter((t) => classifyTransaction(t as never, ctx) === 'real');
    const third = buildDayLedger(real, { categoryName: (id) => id, categoryColor: () => undefined, ...ctx }).find(
      (d) => d.key === '2026-09-03',
    )!;
    expect(third.spent).toBe(1160.5);
    expect(third.segments.map((s) => [s.categoryId, s.value])).toEqual([
      [GROCERY, 780],
      [FOOD, 380.5],
    ]);
  });

  it('the Categories page counts a split transaction once in each category it touches', () => {
    const { byCategory, byGroup } = computeEntityTotals(TXNS, ctx);
    expect(byCategory[GROCERY]).toEqual({ counted: 2, spent: 880 });
    expect(byCategory[FOOD].counted).toBe(5);
    expect(byCategory[HOME].counted).toBe(2);
    expect(byCategory[TRAVEL]).toBeUndefined();
    expect(byGroup['g-trip']).toEqual({ counted: 1, spent: 500 });
  });

  it('a refund shrinks every share in proportion and marks it an estimate', () => {
    expect(expenseShares(TXNS[1], refundTotals, PARTS)).toEqual([
      { categoryId: HOME, amount: 560, labels: ['mop'], estimated: true },
      { categoryId: FOOD, amount: 140, labels: ['snacks'], estimated: true },
    ]);
  });
});

describe('groupParts', () => {
  it('orders by position, reads numeric strings and keeps a repeated row once', () => {
    const rows = [
      part('t', 2, 'b', FOOD, 60),
      part('t', 1, 'a', GROCERY, '780.00' as unknown as number),
      part('t', 2, 'b', FOOD, 60),
    ];
    const grouped = groupParts(rows);
    expect(grouped.t.map((p) => [p.position, p.amount])).toEqual([
      [1, 780],
      [2, 60],
    ]);
  });
});

const budget = (over: Partial<BudgetDef> & { id: string }): BudgetDef => ({
  name: over.id,
  amount: 5000,
  carryover: false,
  isRemainder: false,
  activeFrom: '2026-01-01',
  categoryIds: [],
  groupIds: [],
  ...over,
});

describe('chargesFor', () => {
  const food = budget({ id: 'food', categoryIds: [FOOD] });
  const home = budget({ id: 'home', categoryIds: [GROCERY, HOME] });
  const trips = budget({ id: 'trips', groupIds: ['g-trip'] });
  const misc = budget({ id: 'misc', isRemainder: true });
  const sharesOf = (id: string) => {
    const t = TXNS.find((x) => x.id === id)!;
    return categoryShares(t, Number(t.amount) - (refundTotals[id as keyof typeof refundTotals] ?? 0), PARTS[id]);
  };

  it('charges each share to its own budget and counts the order against the larger', () => {
    const index = buildBudgetIndex([food, home]);
    expect(chargesFor({ shares: sharesOf('order') }, index)).toEqual([
      { budgetId: 'home', amount: 780, countsAsOrder: true, labels: ['milk', 'detergent'] },
      { budgetId: 'food', amount: 60, countsAsOrder: false, labels: ['chips'] },
    ]);
  });

  it('gives the order to the earlier budget on a tie', () => {
    const index = buildBudgetIndex([food, home]);
    const even = [
      { category_id: FOOD, amount: 50, labels: ['a'] },
      { category_id: GROCERY, amount: 50, labels: ['b'] },
    ];
    expect(chargesFor({ shares: even }, index).map((c) => [c.budgetId, c.countsAsOrder])).toEqual([
      ['food', true],
      ['home', false],
    ]);
  });

  it('lets a group with a budget take the transaction whole', () => {
    const index = buildBudgetIndex([food, home, trips]);
    expect(chargesFor({ group_id: 'g-trip', shares: sharesOf('trip-order') }, index)).toEqual([
      { budgetId: 'trips', amount: 500, countsAsOrder: true, labels: [] },
    ]);
  });

  it('falls through a group with no budget to the shares', () => {
    const index = buildBudgetIndex([food, home]);
    expect(chargesFor({ group_id: 'g-trip', shares: sharesOf('trip-order') }, index)).toEqual([
      { budgetId: 'home', amount: 100, countsAsOrder: false, labels: ['water'] },
      { budgetId: 'food', amount: 400, countsAsOrder: true, labels: ['dinner'] },
    ]);
  });

  it('sends a share no budget covers to the remainder, or to nobody', () => {
    expect(chargesFor({ shares: sharesOf('order') }, buildBudgetIndex([food, misc]))).toEqual([
      { budgetId: 'misc', amount: 780, countsAsOrder: true, labels: ['milk', 'detergent'] },
      { budgetId: 'food', amount: 60, countsAsOrder: false, labels: ['chips'] },
    ]);
    expect(chargesFor({ shares: sharesOf('order') }, buildBudgetIndex([food])).map((c) => c.budgetId)).toEqual([
      null,
      'food',
    ]);
  });

  it("counts an order toward no budget's orders when its largest share has no budget", () => {
    const index = buildBudgetIndex([food]);
    const mostlyHome = [
      { category_id: FOOD, amount: 400, labels: ['pizza'] },
      { category_id: HOME, amount: 440, labels: ['mop'] },
    ];
    expect(chargesFor({ shares: mostlyHome }, index).map((c) => [c.budgetId, c.countsAsOrder])).toEqual([
      ['food', false],
      [null, true],
    ]);
    const mostlyFood = [
      { category_id: FOOD, amount: 440, labels: ['pizza'] },
      { category_id: HOME, amount: 400, labels: ['mop'] },
    ];
    expect(chargesFor({ shares: mostlyFood }, index).map((c) => [c.budgetId, c.countsAsOrder])).toEqual([
      ['food', true],
      [null, false],
    ]);
  });

  it('is one unlabelled charge when every share lands in one budget, or nothing is split', () => {
    const index = buildBudgetIndex([food, home]);
    const within = [
      { category_id: GROCERY, amount: 0.1, labels: ['a'] },
      { category_id: HOME, amount: 0.2, labels: ['b'] },
    ];
    expect(chargesFor({ shares: within }, index)).toEqual([
      { budgetId: 'home', amount: 0.3, countsAsOrder: true, labels: [] },
    ]);
    expect(chargesFor({ shares: sharesOf('lunch') }, index)).toEqual([
      { budgetId: 'food', amount: 320.5, countsAsOrder: true, labels: [] },
    ]);
  });
});

describe('keysSplitSince', () => {
  const slugOf = (id: string) => ({ [FOOD]: 'food', [GROCERY]: 'groceries', [HOME]: 'household' })[id];
  const stored = [
    { category: 'shopping', groups: [{ txn_ids: ['order'] }] },
    { category: 'food', groups: [{ txn_ids: ['lunch'] }] },
    { category: 'old', groups: [{}] },
  ];
  const savedAt = (at: string) =>
    groupParts([
      part('order', 1, 'milk', GROCERY, 780, { created_at: at }),
      part('order', 2, 'chips', FOOD, 60, { created_at: at }),
      part('trip-order', 1, 'water', GROCERY, 100, { created_at: at }),
      part('trip-order', 2, 'tip', null, 400, { created_at: at }),
      part('same', 1, 'soap', HOME, 100, { created_at: at }),
      part('same', 2, 'bucket', HOME, 200, { created_at: at }),
    ]);
  const reviewed = '2026-09-10T00:00:00Z';

  it('marks the categories a later split moved money between, and the one it left', () => {
    const stale = keysSplitSince(TXNS, savedAt('2026-09-11T08:00:00Z'), reviewed, stored, slugOf);
    expect([...stale].sort()).toEqual(['food', 'groceries', 'shopping']);
  });

  it('leaves stored lines alone when the review was written after the split', () => {
    expect(keysSplitSince(TXNS, savedAt('2026-09-09T08:00:00Z'), reviewed, stored, slugOf).size).toBe(0);
  });

  it('ignores a grouped transaction, parts in one category, and a missing review date', () => {
    const later = savedAt('2026-09-11T08:00:00Z');
    const onlyOthers = TXNS.filter((t) => t.id !== 'order');
    expect(keysSplitSince(onlyOthers, later, reviewed, stored, slugOf).size).toBe(0);
    expect(keysSplitSince(TXNS, later, null, stored, slugOf).size).toBe(0);
    expect(keysSplitSince(TXNS, {}, reviewed, stored, slugOf).size).toBe(0);
  });
});
