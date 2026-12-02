import { describe, expect, it } from 'vitest';
import {
  PENSION_RAW_TYPE,
  computeCashHolding,
  computeFdHolding,
  computeLedgerHolding,
  computePortfolio,
  type LedgerTxn,
  type UnitObservation,
} from '../investmentMath';

let seq = 0;
const txn = (over: Partial<LedgerTxn> & Pick<LedgerTxn, 'type' | 'date' | 'amount'>): LedgerTxn => ({
  id: `t${++seq}`,
  assetId: over.assetId ?? 'a',
  accountRef: '',
  units: null,
  ...over,
});

const fdTerms = (over: Record<string, unknown> = {}) => ({
  bank: 'Example Bank',
  start_date: '2025-01-01',
  maturity_date: '2027-01-01',
  rate: 7,
  interest: 'cumulative',
  frequency: 'quarterly',
  convention: 'kotak',
  ...over,
});

const principal = (assetId = 'a') => txn({ assetId, type: 'contribution', date: '2025-01-01', amount: 100000 });

describe('computeFdHolding', () => {
  it('values an active deposit at its accrued amount, with the principal as invested', () => {
    const h = computeFdHolding('a', [principal()], fdTerms(), '2026-01-01');
    expect(h.held).toBe(true);
    expect(h.kind).toBe('fd');
    expect(h.invested).toBe(100000);
    expect(h.value).toBe(107185.9);
    expect(h.unrealisedGain).toBe(7185.9);
    expect(h.valueDate).toBe('2026-01-01');
    expect(h.fd?.status).toBe('active');
    expect(h.xirr).toBeCloseTo(0.071859, 5);
  });

  it('pays the maturity amount out on the maturity date by default', () => {
    const h = computeFdHolding('a', [principal()], fdTerms({ maturity_date: '2026-01-01' }), '2026-06-01');
    expect(h.held).toBe(false);
    expect(h.value).toBe(0);
    expect(h.invested).toBe(0);
    expect(h.realisedGain).toBe(7185.9);
    expect(h.flows).toEqual([
      { date: '2025-01-01', amount: -100000 },
      { date: '2026-01-01', amount: 107185.9 },
    ]);
    expect(h.fd).toMatchObject({ status: 'matured', closedAmount: 107185.9, closedOn: '2026-01-01' });
  });

  it('keeps a renewed deposit held, and flags the renewal as unrecorded', () => {
    const all = computeFdHolding(
      'a',
      [principal()],
      fdTerms({ maturity_date: '2026-01-01', on_maturity: 'renew_all' }),
      '2026-02-01',
    );
    expect(all.held).toBe(true);
    expect(all.value).toBe(107185.9);
    expect(all.fd?.renewalDue).toBe(true);

    const principalOnly = computeFdHolding(
      'a',
      [principal()],
      fdTerms({ maturity_date: '2026-01-01', on_maturity: 'renew_principal' }),
      '2026-02-01',
    );
    expect(principalOnly.value).toBe(100000);
    expect(principalOnly.realisedGain).toBe(7185.9);
    expect(principalOnly.flows.at(-1)).toEqual({ date: '2026-01-01', amount: 7185.9 });
  });

  it('closes on the recorded amount, which overrides the derived one', () => {
    const close = txn({ type: 'fd_close', date: '2025-07-01', amount: -101500 });
    const h = computeFdHolding('a', [principal(), close], fdTerms(), '2026-01-01');
    expect(h.held).toBe(false);
    expect(h.realisedGain).toBe(1500);
    expect(h.fd).toMatchObject({ status: 'closed', closedAmount: 101500, closedOn: '2025-07-01' });
    expect(h.flows.at(-1)).toEqual({ date: '2025-07-01', amount: 101500 });
  });

  it('counts payouts received so far as realised, with value at the principal', () => {
    const h = computeFdHolding('a', [principal()], fdTerms({ interest: 'payout' }), '2025-08-01');
    expect(h.value).toBe(100000);
    expect(h.unrealisedGain).toBe(0);
    expect(h.realisedGain).toBe(3471.24);
    expect(h.fd?.received).toBe(3471.24);
    expect(h.flows).toEqual([
      { date: '2025-01-01', amount: -100000 },
      { date: '2025-04-01', amount: 1726.03 },
      { date: '2025-07-01', amount: 1745.21 },
    ]);
  });

  it('leaves out a payout due on the close date, which the close amount already holds', () => {
    const close = txn({ type: 'fd_close', date: '2025-07-01', amount: -101750 });
    const h = computeFdHolding('a', [principal(), close], fdTerms({ interest: 'payout' }), '2026-01-01');
    expect(h.fd?.received).toBe(1726.03);
    expect(h.realisedGain).toBe(3476.03);
  });

  it('counts the maturity-day payout once when the close is recorded after maturity', () => {
    const terms = fdTerms({ interest: 'payout', maturity_date: '2026-01-01' });
    const closeOn = (date: string) =>
      computeFdHolding('a', [principal(), txn({ type: 'fd_close', date, amount: -101800 })], terms, '2026-02-01');
    const onTime = closeOn('2026-01-01');
    const late = closeOn('2026-01-03');
    expect(late.fd?.received).toBe(onTime.fd?.received);
    expect(late.realisedGain).toBe(onTime.realisedGain);
    expect(late.flows.filter((f) => f.date === '2026-01-01')).toEqual([]);
    expect(late.xirr!).toBeLessThan(onTime.xirr!);
    expect(late.xirr!).toBeGreaterThan(onTime.xirr! - 0.005);
  });

  it('marks a deposit with unreadable terms or no principal as incomplete', () => {
    expect(computeFdHolding('a', [principal()], { rate: 7 }, '2026-01-01').incompleteHistory).toBe(true);
    expect(computeFdHolding('a', [], fdTerms(), '2026-01-01').incompleteHistory).toBe(true);
  });
});

describe('computeLedgerHolding', () => {
  const rows = [
    txn({ type: 'contribution', date: '2025-05-15', amount: 1800, rawType: 'employee' }),
    txn({ type: 'contribution', date: '2025-05-15', amount: 550, rawType: 'employer' }),
    txn({ type: 'contribution', date: '2025-05-15', amount: 1250, rawType: PENSION_RAW_TYPE }),
    txn({ type: 'contribution', date: '2025-06-15', amount: 1800, rawType: 'employee' }),
    txn({ type: 'contribution', date: '2025-06-15', amount: 550, rawType: 'employer' }),
    txn({ type: 'contribution', date: '2025-06-15', amount: 1250, rawType: PENSION_RAW_TYPE }),
    txn({ type: 'interest', date: '2026-03-31', amount: 300 }),
  ];

  it('values the balance from its rows, with interest as the gain and pension kept apart', () => {
    const h = computeLedgerHolding('a', rows, [{ assetId: 'a', accountRef: '', asOf: '2026-04-30', units: null, value: 5000 }]);
    expect(h.value).toBe(5000);
    expect(h.invested).toBe(4700);
    expect(h.unrealisedGain).toBe(300);
    expect(h.pension).toBe(2500);
    expect(h.valueDate).toBe('2026-04-30');
    expect(h.held).toBe(true);
    expect(h.flows).toEqual([
      { date: '2025-05-15', amount: -1800 },
      { date: '2025-05-15', amount: -550 },
      { date: '2025-06-15', amount: -1800 },
      { date: '2025-06-15', amount: -550 },
    ]);
    expect(h.xirr).not.toBeNull();
  });

  it('flags rows that no longer add up to the passbook balance', () => {
    const obs = (value: number) => [{ assetId: 'a', accountRef: '', asOf: '2026-04-30', units: null, value }];
    expect(computeLedgerHolding('a', rows, obs(5000)).balanceMismatch).toBe(false);
    expect(computeLedgerHolding('a', rows, obs(5300)).balanceMismatch).toBe(true);
    expect(computeLedgerHolding('a', rows, []).balanceMismatch).toBe(false);
  });

  it('treats transfers in as money in and withdrawals as money out', () => {
    const h = computeLedgerHolding(
      'a',
      [
        txn({ type: 'transfer_in', date: '2025-01-10', amount: 10000 }),
        txn({ type: 'withdrawal', date: '2025-09-10', amount: -2000 }),
        txn({ type: 'interest', date: '2026-03-31', amount: 600 }),
      ],
      [],
    );
    expect(h.value).toBe(8600);
    expect(h.invested).toBe(8000);
    expect(h.flows).toEqual([
      { date: '2025-01-10', amount: -10000 },
      { date: '2025-09-10', amount: 2000 },
    ]);
  });

  it('falls back to the latest balance entry, value only, when there are no rows', () => {
    const obs: UnitObservation[] = [
      { assetId: 'a', accountRef: '', asOf: '2025-03-31', units: null, value: 90000 },
      { assetId: 'a', accountRef: '', asOf: '2026-03-31', units: null, value: 120000 },
    ];
    const h = computeLedgerHolding('a', [], obs);
    expect(h.valueOnly).toBe(true);
    expect(h.value).toBe(120000);
    expect(h.invested).toBeNull();
    expect(h.xirr).toBeNull();
  });
});

describe('computeCashHolding', () => {
  it('takes the latest balance', () => {
    const h = computeCashHolding('b', [
      { assetId: 'b', accountRef: '', asOf: '2026-10-01', units: null, value: 50000 },
      { assetId: 'b', accountRef: '', asOf: '2026-11-01', units: null, value: 42000.5 },
    ]);
    expect(h).toMatchObject({ isCash: true, held: true, value: 42000.5, valueDate: '2026-11-01' });
  });
});

describe('computePortfolio across classes', () => {
  const assets = [
    { id: 'fund', assetClass: 'mutual_fund' },
    { id: 'fd', assetClass: 'fd', terms: fdTerms() },
    { id: 'bank', assetClass: 'bank' },
    { id: 'epf', assetClass: 'epf' },
  ];
  const transactions = [
    txn({ assetId: 'fund', type: 'buy', date: '2025-01-01', amount: 10000, units: 100 }),
    principal('fd'),
  ];
  const observations: UnitObservation[] = [
    { assetId: 'bank', accountRef: '', asOf: '2026-01-01', units: null, value: 25000 },
    { assetId: 'epf', accountRef: '', asOf: '2025-12-31', units: null, value: 60000 },
  ];
  const prices = [{ assetId: 'fund', date: '2026-01-01', price: 110 }];

  const portfolio = computePortfolio({ transactions, prices, observations, assets, asOf: '2026-01-01' });

  it('builds holdings for assets that have no transactions', () => {
    expect(portfolio.holdings.map((h) => h.assetId).sort()).toEqual(['bank', 'epf', 'fd', 'fund']);
  });

  it('keeps bank cash in net worth and out of investments and returns', () => {
    expect(portfolio.totals.cash).toBe(25000);
    expect(portfolio.totals.value).toBe(11000 + 107185.9 + 60000);
    expect(portfolio.totals.netWorth).toBe(25000 + 11000 + 107185.9 + 60000);
    expect(portfolio.totals.invested).toBe(10000 + 100000);
    expect(portfolio.totals.unrealisedGain).toBeCloseTo(1000 + 7185.9, 2);
  });

  it('counts a value-only balance in value but not in returns', () => {
    expect(portfolio.totals.valueOnlyCount).toBe(1);
    const withoutEpf = computePortfolio({
      transactions,
      prices,
      observations: observations.filter((o) => o.assetId !== 'epf'),
      assets: assets.filter((a) => a.id !== 'epf'),
      asOf: '2026-01-01',
    });
    expect(portfolio.totals.xirr).toBe(withoutEpf.totals.xirr);
    expect(portfolio.totals.xirr).toBeCloseTo(0.0742, 3);
  });

  it('values every asset by units when no asset list is given', () => {
    const plain = computePortfolio({ transactions, prices, asOf: '2026-01-01' });
    expect(plain.holdings.find((h) => h.assetId === 'fd')?.kind).toBe('units');
  });
});

describe('crypto units', () => {
  const buy = (assetId: string) => txn({ assetId, type: 'buy', date: '2025-06-10', amount: 2500, units: 0.0005 });
  const prices = [
    { assetId: 'coin', date: '2026-01-01', price: 6000000 },
    { assetId: 'fund', date: '2026-01-01', price: 6000000 },
  ];
  const portfolio = computePortfolio({
    transactions: [buy('coin'), buy('fund')],
    prices,
    assets: [
      { id: 'coin', assetClass: 'crypto' },
      { id: 'fund', assetClass: 'mutual_fund' },
    ],
    asOf: '2026-01-01',
  });
  const byId = (id: string) => portfolio.holdings.find((h) => h.assetId === id)!;

  it('keeps a balance under 0.001 of a coin as held, where a fund would round it away', () => {
    expect(byId('coin')).toMatchObject({ held: true, units: 0.0005, value: 3000 });
    expect(byId('fund').held).toBe(false);
  });

  const afterSelling = (units: number) =>
    computePortfolio({
      transactions: [buy('coin'), txn({ assetId: 'coin', type: 'sell', date: '2025-07-01', amount: -3100, units })],
      prices,
      assets: [{ id: 'coin', assetClass: 'crypto' }],
      asOf: '2026-01-01',
    }).holdings[0];

  it('flags selling more than a millionth of a coin beyond what was bought', () => {
    expect(afterSelling(-0.000502).incompleteHistory).toBe(true);
  });

  it('treats a per-trade rounding remainder as sold out, not short', () => {
    expect(afterSelling(-0.00050001)).toMatchObject({ incompleteHistory: false, held: false });
  });
});
