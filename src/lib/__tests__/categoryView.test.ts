import { describe, it, expect } from 'vitest';
import { belongsIn, makeShareFor, splitIdsIn, viewCategory } from '@/lib/categoryView';
import { categoryChartData, spentByCategory } from '@/lib/transactionMath';
import { groupParts, UNCATEGORIZED, type TransactionPart } from '@/lib/splitMath';
import type { TransactionWithCategory } from '@/types/database';

const FOOD = 'cat-food';
const GROCERY = 'cat-grocery';
const HOME = 'cat-home';

const txn = (id: string, amount: number, over: Record<string, unknown> = {}) =>
  ({
    id,
    amount,
    direction: 'debit',
    is_expense: true,
    is_income: false,
    category_id: GROCERY,
    cashback_month: null,
    ...over,
  }) as unknown as TransactionWithCategory;

const part = (
  transaction_id: string,
  position: number,
  category_id: string | null,
  amount: number,
): TransactionPart => ({
  id: `${transaction_id}-${position}`,
  transaction_id,
  position,
  label: `item ${position}`,
  category_id,
  amount,
  amount_entered: true,
});

const PARTS = groupParts([
  part('order', 0, GROCERY, 540),
  part('order', 1, FOOD, 200),
  part('order', 2, null, 100),
  part('same', 0, HOME, 100),
  part('same', 1, HOME, 200),
  part('single', 0, FOOD, 50),
  part('income', 0, FOOD, 10),
  part('income', 1, HOME, 20),
]);

const CATEGORIES = [
  { id: FOOD, name: 'Food', color: '#111111', icon: 'F' },
  { id: GROCERY, name: 'Groceries', color: '#222222', icon: 'G' },
];

describe('viewCategory', () => {
  it('names the category, the uncategorised view, or neither', () => {
    expect(viewCategory(FOOD, false)).toBe(FOOD);
    expect(viewCategory(undefined, true)).toBe(UNCATEGORIZED);
    expect(viewCategory(undefined, undefined)).toBeNull();
  });
});

describe('splitIdsIn', () => {
  it('lists the transactions with a part in the category, in a fixed order', () => {
    expect(splitIdsIn(PARTS, FOOD)).toEqual(['income', 'order']);
    expect(splitIdsIn(PARTS, HOME)).toEqual(['income', 'same']);
    expect(splitIdsIn(PARTS, 'cat-travel')).toEqual([]);
  });

  it('reads parts without a category for the uncategorised view', () => {
    expect(splitIdsIn(PARTS, UNCATEGORIZED)).toEqual(['order']);
  });

  it('ignores a lone part, which splits nothing', () => {
    expect(splitIdsIn(PARTS, FOOD)).not.toContain('single');
  });
});

describe('belongsIn', () => {
  it('lists a split transaction under every category it has a part in', () => {
    const order = txn('order', 840);
    expect(belongsIn(order, PARTS, GROCERY)).toBe(true);
    expect(belongsIn(order, PARTS, FOOD)).toBe(true);
    expect(belongsIn(order, PARTS, UNCATEGORIZED)).toBe(true);
    expect(belongsIn(order, PARTS, HOME)).toBe(false);
  });

  it("drops a split transaction whose own category no part agrees with", () => {
    const drifted = txn('order', 840, { category_id: HOME });
    expect(belongsIn(drifted, PARTS, HOME)).toBe(false);
  });

  it('goes by its own category when it is not split', () => {
    expect(belongsIn(txn('plain', 100, { category_id: FOOD }), PARTS, FOOD)).toBe(true);
    expect(belongsIn(txn('plain', 100, { category_id: FOOD }), PARTS, GROCERY)).toBe(false);
    expect(belongsIn(txn('loose', 100, { category_id: null }), PARTS, UNCATEGORIZED)).toBe(true);
    expect(belongsIn(txn('single', 50, { category_id: HOME }), PARTS, FOOD)).toBe(false);
  });

  it('ignores parts on a credit', () => {
    const income = txn('income', 30, { direction: 'credit', category_id: GROCERY });
    expect(belongsIn(income, PARTS, GROCERY)).toBe(true);
    expect(belongsIn(income, PARTS, FOOD)).toBe(false);
  });
});

describe('makeShareFor', () => {
  it('gives the share in the category and the whole it is part of', () => {
    const order = txn('order', 840);
    expect(makeShareFor(FOOD, PARTS, {})(order)).toEqual({ amount: 200, of: 840 });
    expect(makeShareFor(GROCERY, PARTS, {})(order)).toEqual({ amount: 540, of: 840 });
    expect(makeShareFor(UNCATEGORIZED, PARTS, {})(order)).toEqual({ amount: 100, of: 840 });
  });

  it('shrinks with a refund, against what is left of the transaction', () => {
    expect(makeShareFor(FOOD, PARTS, { order: 420 })(txn('order', 840))).toEqual({ amount: 100, of: 420 });
  });

  it('is nothing when the whole transaction counts in the category', () => {
    expect(makeShareFor(HOME, PARTS, {})(txn('same', 300, { category_id: HOME }))).toBeNull();
    expect(makeShareFor(FOOD, PARTS, {})(txn('plain', 100, { category_id: FOOD }))).toBeNull();
  });

  it('is nothing outside a category view, and for a transaction refunded in full', () => {
    expect(makeShareFor(null, PARTS, {})(txn('order', 840))).toBeNull();
    expect(makeShareFor(FOOD, PARTS, { order: 840 })(txn('order', 840))).toBeNull();
  });
});

describe('a category view totals only what was spent in that category', () => {
  const rows = [txn('order', 840), txn('lunch', 60, { category_id: FOOD })];

  it('Spent is the shares in the category, not the whole of each row', () => {
    expect(spentByCategory(rows, {}, new Set(), PARTS)[FOOD]).toBe(260);
  });

  it('the donut leaves out what the same transactions spent elsewhere', () => {
    const all = categoryChartData(rows, {}, new Set(), CATEGORIES, PARTS, Infinity);
    expect(all.map((s) => s.name).sort()).toEqual(['Food', 'Groceries', 'Uncategorized']);

    const food = categoryChartData(rows, {}, new Set(), CATEGORIES, PARTS, Infinity, FOOD);
    expect(food).toHaveLength(1);
    expect(food[0]).toMatchObject({ name: 'Food', value: 260 });
  });
});
