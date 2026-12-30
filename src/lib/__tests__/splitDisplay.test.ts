import { describe, it, expect } from 'vitest';
import { makeSplitFor } from '@/lib/splitDisplay';
import { groupParts, type TransactionPart } from '@/lib/splitMath';

const part = (transaction_id: string, position: number, category_id: string | null, amount: number): TransactionPart => ({
  id: `${transaction_id}-${position}`,
  transaction_id,
  position,
  label: `part ${position}`,
  category_id,
  amount,
  amount_entered: true,
});

const categories = [
  { id: 'food', icon: '🍕', name: 'Food' },
  { id: 'grocery', icon: '🛒', name: 'Groceries' },
  { id: 'home', icon: '🧽', name: 'Household' },
];

const splitFor = makeSplitFor(
  groupParts([
    part('order', 0, 'grocery', 520),
    part('order', 1, 'food', 60),
    part('order', 2, 'home', 260),
    part('same', 0, 'food', 10),
    part('same', 1, 'food', 20),
    part('loose', 0, null, 70),
    part('loose', 1, 'food', 30),
    part('gone', 0, 'deleted', 70),
    part('gone', 1, 'food', 30),
    part('single', 0, 'food', 10),
  ]),
  categories,
);

describe('makeSplitFor', () => {
  it('draws the largest category and counts the rest, whatever the row says', () => {
    expect(splitFor({ id: 'order', category_id: 'food', direction: 'debit' })).toEqual({
      category: categories[1],
      more: 2,
    });
  });

  it('counts nothing extra when every part is in one category', () => {
    expect(splitFor({ id: 'same', category_id: 'grocery' })).toEqual({ category: categories[0], more: 0 });
  });

  it('has no category when the largest share has none or its category is gone', () => {
    expect(splitFor({ id: 'loose', category_id: 'food' })).toEqual({ category: null, more: 1 });
    expect(splitFor({ id: 'gone', category_id: 'food' })).toEqual({ category: null, more: 1 });
  });

  it('is null for a transaction that is not split', () => {
    expect(splitFor({ id: 'none', category_id: 'food' })).toBeNull();
    expect(splitFor({ id: 'single', category_id: 'food' })).toBeNull();
    expect(splitFor({ id: 'order', category_id: 'food', direction: 'credit' })).toBeNull();
  });
});
