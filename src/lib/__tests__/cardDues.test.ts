import { describe, it, expect } from 'vitest';
import { cardDues, cardDuesByMonth, istMonthStart, type CardTxn } from '@/lib/cardDues';

const card = {
  display: 'Example Card ••1111',
  bankName: 'Example',
  accountLast4: '1111',
  rawAccounts: [
    { bankName: 'Example', accountLast4: '1111' },
    { bankName: 'Example Bank', accountLast4: '1111' },
  ],
};

let seq = 0;
const txn = (over: Partial<CardTxn>): CardTxn => ({
  id: `t${++seq}`,
  amount: 100,
  is_expense: true,
  is_income: false,
  category_id: null,
  cashback_month: null,
  direction: 'debit',
  bank_name: 'Example',
  account_last4: '1111',
  ...over,
});

const none = { duplicateExcludeIds: new Set<string>(), refundTotals: {}, refundAllocations: {} };

describe('card dues', () => {
  it("sums a card's debits across its merged accounts", () => {
    const rows = [txn({ amount: 500 }), txn({ amount: 250, bank_name: 'Example Bank' })];
    const out = cardDues([card], rows, none);
    expect(out.total).toBe(750);
    expect(out.cards[0]).toMatchObject({ charged: 750, count: 2 });
  });

  it('leaves out credits, other accounts, duplicates and refunds, but keeps charges not counted as spending', () => {
    const dup = txn({ amount: 900 });
    const refunded = txn({ amount: 400 });
    const rows = [
      txn({ amount: 300 }),
      txn({ amount: 1000, direction: 'credit', is_expense: false, is_income: true }),
      txn({ amount: 700, account_last4: '2222' }),
      txn({ amount: 600, is_expense: false }),
      dup,
      refunded,
    ];
    const out = cardDues([card], rows, {
      duplicateExcludeIds: new Set([dup.id]),
      refundTotals: { [refunded.id]: 150 },
      refundAllocations: {},
    });
    expect(out.total).toBe(300 + 600 + 250);
  });

  it('starts the month at midnight IST', () => {
    expect(istMonthStart(new Date('2026-11-30T19:00:00Z'))).toBe('2026-12-01T00:00:00+05:30');
    expect(istMonthStart(new Date('2026-11-30T18:00:00Z'))).toBe('2026-11-01T00:00:00+05:30');
  });
});

describe('card dues by month', () => {
  it('groups each card debit into its IST month', () => {
    const rows = [
      txn({ amount: 100, transacted_at: '2026-10-31T19:00:00Z' }),
      txn({ amount: 200, transacted_at: '2026-10-31T18:00:00Z' }),
    ];
    expect([...cardDuesByMonth([card], rows, none)]).toEqual([
      ['2026-11', 100],
      ['2026-10', 200],
    ]);
  });
});
