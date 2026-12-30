import { describe, it, expect } from 'vitest';
import {
  categoryShares,
  dominantCategoryId,
  isSplit,
  shareIn,
  UNCATEGORIZED,
  type PartsByTxn,
  type SplitPart,
  type TransactionPart,
} from '@/lib/splitMath';
import { SPLIT_CASES } from '@/lib/splitMath.cases';

describe('categoryShares, against the fixture shared with the backend', () => {
  for (const c of SPLIT_CASES) {
    it(c.name, () => {
      expect(categoryShares(c.txn, c.net, c.parts)).toEqual(c.shares);
      expect(dominantCategoryId(c.txn, c.parts)).toBe(c.dominant);
    });
  }

  it('always adds up to the net, to the paisa', () => {
    let seed = 7;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const cats = ['a', 'b', 'c', null];
    for (let run = 0; run < 2000; run++) {
      const count = 2 + Math.floor(next() * 6);
      const parts: SplitPart[] = Array.from({ length: count }, (_, i) => ({
        position: i,
        label: `p${i}`,
        category_id: cats[Math.floor(next() * cats.length)],
        amount: Math.floor(next() * 500000 + 1) / 100,
        amount_entered: next() > 0.5,
      }));
      const net = Math.floor(next() * 2000000 + 1) / 100;
      const shares = categoryShares({ category_id: 'a', direction: 'debit' }, net, parts);
      expect(shares.reduce((s, x) => s + Math.round(x.amount * 100), 0)).toBe(Math.round(net * 100));
      expect(shares.every((s) => s.amount > 0)).toBe(true);
      expect(new Set(shares.map((s) => s.category_id)).size).toBe(shares.length);
    }
  });
});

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

describe('isSplit and shareIn', () => {
  const parts: PartsByTxn = {
    order: [part('order', 1, 'grocery', 780), part('order', 2, 'food', 60)],
    same: [part('same', 1, 'home', 100), part('same', 2, 'home', 200)],
    loose: [part('loose', 1, 'food', 40), part('loose', 2, null, 60)],
    single: [part('single', 1, 'food', 500)],
  };

  it('is split only across more than one category, and never on a credit', () => {
    expect(isSplit({ id: 'order', category_id: 'grocery' }, parts)).toBe(true);
    expect(isSplit({ id: 'loose', category_id: 'food' }, parts)).toBe(true);
    expect(isSplit({ id: 'same', category_id: 'home' }, parts)).toBe(false);
    expect(isSplit({ id: 'single', category_id: 'food' }, parts)).toBe(false);
    expect(isSplit({ id: 'plain', category_id: 'food' }, parts)).toBe(false);
    expect(isSplit({ id: 'order', category_id: 'grocery', direction: 'credit' }, parts)).toBe(false);
  });

  it('finds the share in a category, the uncategorised one included', () => {
    expect(shareIn({ id: 'order', category_id: 'grocery' }, 840, parts, 'food')?.amount).toBe(60);
    expect(shareIn({ id: 'order', category_id: 'grocery' }, 420, parts, 'food')?.amount).toBe(30);
    expect(shareIn({ id: 'order', category_id: 'grocery' }, 840, parts, 'travel')).toBeNull();
    expect(shareIn({ id: 'loose', category_id: 'food' }, 100, parts, UNCATEGORIZED)?.amount).toBe(60);
    expect(shareIn({ id: 'plain', category_id: null }, 75, parts, UNCATEGORIZED)?.amount).toBe(75);
    expect(shareIn({ id: 'plain', category_id: 'food' }, 75, parts, 'food')?.amount).toBe(75);
  });
});
