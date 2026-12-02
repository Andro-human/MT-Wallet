import { describe, it, expect } from 'vitest';
import { computePortfolio, type LedgerTxn } from '@/lib/investmentMath';
import { leftOutCount, netWorthSeries, periodChange, portfolioHistory, seriesOf, type MonthPrice } from '@/lib/investmentHistory';

let seq = 0;
const txn = (assetId: string, date: string, type: LedgerTxn['type'], units: number, amount: number): LedgerTxn => ({
  id: `t${++seq}`,
  assetId,
  accountRef: 'acct',
  date,
  type,
  units,
  amount,
});
const mp = (assetId: string, month: string, price: number, currency = 'INR', day = '28'): MonthPrice => ({
  assetId,
  month,
  date: `${month}-${day}`,
  price,
  currency,
});
const all = () => true;

describe('portfolio history', () => {
  it('values each month-end at that month’s price, carrying the last one forward', () => {
    const history = portfolioHistory({
      assets: [{ id: 'a', assetClass: 'mutual_fund' }],
      transactions: [txn('a', '2026-01-10', 'buy', 10, 1000)],
      observations: [],
      monthPrices: [mp('a', '2026-01', 105), mp('a', '2026-03', 120)],
      fx: [],
      lastMonth: '2026-03',
    });
    expect(seriesOf(history, all, null)).toEqual([
      { date: '2026-01-31', value: 1050, invested: 1000, estimated: false },
      { date: '2026-02-28', value: 1050, invested: 1000, estimated: false },
      { date: '2026-03-31', value: 1200, invested: 1000, estimated: false },
    ]);
  });

  it('drops to the cost of what is left after a sale, and never adds the realised gain', () => {
    const history = portfolioHistory({
      assets: [{ id: 'a', assetClass: 'in_stock' }],
      transactions: [txn('a', '2026-01-10', 'buy', 10, 1000), txn('a', '2026-02-10', 'sell', -6, -900)],
      observations: [],
      monthPrices: [mp('a', '2026-01', 110), mp('a', '2026-02', 150)],
      fx: [],
      lastMonth: '2026-02',
    });
    expect(seriesOf(history, all, null).map((p) => [p.value, p.invested])).toEqual([
      [1100, 1000],
      [600, 400],
    ]);
  });

  it('carries a holding at its invested value before its first price, marked estimated', () => {
    const history = portfolioHistory({
      assets: [{ id: 'a', assetClass: 'mutual_fund' }],
      transactions: [txn('a', '2026-01-10', 'buy', 10, 1000)],
      observations: [],
      monthPrices: [mp('a', '2026-02', 101)],
      fx: [],
      lastMonth: '2026-02',
    });
    const series = seriesOf(history, all, null);
    expect(series[0]).toEqual({ date: '2026-01-31', value: 1000, invested: 1000, estimated: true });
    expect(series[1].estimated).toBe(false);
  });

  it('converts a foreign price at the rate on its own date', () => {
    const history = portfolioHistory({
      assets: [{ id: 'a', assetClass: 'us_stock' }],
      transactions: [{ ...txn('a', '2026-01-10', 'buy', 2, 100), currency: 'USD', amountInr: 8800 }],
      observations: [],
      monthPrices: [mp('a', '2026-01', 60, 'USD', '30'), mp('a', '2026-02', 70, 'USD', '27')],
      fx: [
        { currency: 'USD', date: '2026-01-29', inrPerUnit: 89 },
        { currency: 'USD', date: '2026-02-27', inrPerUnit: 90 },
        { currency: 'USD', date: '2026-03-02', inrPerUnit: 99 },
      ],
      lastMonth: '2026-02',
    });
    expect(seriesOf(history, all, null).map((p) => p.value)).toEqual([2 * 60 * 89, 2 * 70 * 90]);
  });

  it('selects one asset, starts at its first holding month, and ends on today’s figures', () => {
    const transactions = [txn('a', '2026-01-10', 'buy', 10, 1000), txn('b', '2026-03-05', 'buy', 5, 500)];
    const assets = [
      { id: 'a', assetClass: 'mutual_fund' },
      { id: 'b', assetClass: 'mutual_fund' },
    ];
    const history = portfolioHistory({
      assets,
      transactions,
      observations: [],
      monthPrices: [mp('a', '2026-01', 100), mp('b', '2026-03', 110)],
      fx: [],
      lastMonth: '2026-03',
    });
    const today = computePortfolio({
      assets,
      transactions,
      prices: [{ assetId: 'b', date: '2026-04-02', price: 120 }],
      asOf: '2026-04-02',
    });
    const series = seriesOf(history, (h) => h.assetId === 'b', { date: '2026-04-02', holdings: today.holdings });
    expect(series).toEqual([
      { date: '2026-03-31', value: 550, invested: 500, estimated: false },
      { date: '2026-04-02', value: 600, invested: 500, estimated: false },
    ]);
  });

  it('leaves incomplete histories out of both lines and counts them', () => {
    const transactions = [txn('a', '2026-01-10', 'buy', 10, 1000), txn('x', '2026-01-10', 'sell', -5, -500)];
    const history = portfolioHistory({
      assets: [
        { id: 'a', assetClass: 'in_stock' },
        { id: 'x', assetClass: 'in_stock' },
      ],
      transactions: [...transactions, txn('x', '2026-01-11', 'buy', 10, 900)],
      observations: [],
      monthPrices: [mp('a', '2026-01', 100), mp('x', '2026-01', 100)],
      fx: [],
      lastMonth: '2026-01',
    });
    expect(seriesOf(history, all, null)).toEqual([{ date: '2026-01-31', value: 1000, invested: 1000, estimated: false }]);
    expect(leftOutCount(history[0].holdings, all)).toBe(1);
  });

  it('leaves a holding out of every month when it is left out today', () => {
    const assets = [
      { id: 'a', assetClass: 'mutual_fund' },
      { id: 'b', assetClass: 'mutual_fund' },
    ];
    const transactions = [txn('a', '2026-01-10', 'buy', 10, 1000), txn('b', '2026-01-10', 'buy', 10, 1000)];
    const history = portfolioHistory({
      assets,
      transactions,
      observations: [],
      monthPrices: [mp('a', '2026-01', 100), mp('b', '2026-01', 150)],
      fx: [],
      lastMonth: '2026-01',
    });
    const today = computePortfolio({
      assets,
      transactions,
      prices: [
        { assetId: 'a', date: '2026-02-02', price: 100 },
        { assetId: 'b', date: '2026-02-02', price: 150 },
      ],
      asOf: '2026-02-02',
      awaitingCas: new Map([['b', { reason: 'no_nav' as const, casUnits: 10, casAsOf: '2026-01-10', cdslUnits: 12, cdslAsOf: '2026-01-31' }]]),
    });
    expect(seriesOf(history, all, { date: '2026-02-02', holdings: today.holdings }).map((p) => [p.value, p.invested])).toEqual([
      [1000, 1000],
      [1000, 1000],
    ]);
    const worth = netWorthSeries(history, { date: '2026-02-02', holdings: today.holdings, dues: 0 }, new Map());
    expect(worth.points.map((p) => p.breakdown?.returns)).toEqual([0, 0]);
    expect(worth.points.map((p) => p.value)).toEqual([2500, 2800]);
  });
});

describe('unpriced today', () => {
  it('draws a holding with no price today at invested, as its month-ends were', () => {
    const assets = [
      { id: 'a', assetClass: 'mutual_fund' },
      { id: 'b', assetClass: 'mutual_fund' },
    ];
    const transactions = [txn('a', '2026-01-10', 'buy', 10, 1000), txn('b', '2026-01-10', 'buy', 10, 1000)];
    const history = portfolioHistory({ assets, transactions, observations: [], monthPrices: [mp('a', '2026-01', 100)], fx: [], lastMonth: '2026-01' });
    const today = computePortfolio({ assets, transactions, prices: [{ assetId: 'a', date: '2026-02-02', price: 100 }], asOf: '2026-02-02' });
    expect(seriesOf(history, all, { date: '2026-02-02', holdings: today.holdings }).map((p) => [p.value, p.invested, p.estimated])).toEqual([
      [2000, 2000, true],
      [2000, 2000, true],
    ]);
    expect(netWorthSeries(history, { date: '2026-02-02', holdings: today.holdings, dues: 0 }, new Map()).points.map((p) => p.value)).toEqual([2000, 2000]);
  });
});

describe('net worth history', () => {
  it('adds bank cash once entered, takes off each month’s card dues, and ends on today', () => {
    const assets = [
      { id: 'a', assetClass: 'mutual_fund' },
      { id: 'bank', assetClass: 'bank' },
    ];
    const transactions = [txn('a', '2026-01-10', 'buy', 10, 1000)];
    const observations = [{ assetId: 'bank', accountRef: '', asOf: '2026-02-15', units: null, value: 5000 }];
    const history = portfolioHistory({
      assets,
      transactions,
      observations,
      monthPrices: [mp('a', '2026-01', 100), mp('a', '2026-02', 110)],
      fx: [],
      lastMonth: '2026-02',
    });
    const today = computePortfolio({
      assets,
      transactions,
      observations,
      prices: [{ assetId: 'a', date: '2026-03-02', price: 120 }],
      asOf: '2026-03-02',
    });
    const out = netWorthSeries(history, { date: '2026-03-02', holdings: today.holdings, dues: 300 }, new Map([['2026-02', 700]]));
    expect(out.points.map((p) => p.value)).toEqual([1000, 1100 + 5000 - 700, 1200 + 5000 - 300]);
    expect(out.points.map((p) => p.invested)).toEqual([1000, 1000 + 5000 - 700, 1000 + 5000 - 300]);
    expect(out.points[2].breakdown).toEqual({ investments: 1200, bank: 5000, dues: 300, returns: 200 });
    expect(out.bankFrom).toBe('2026-02-28');
  });
});

describe('period change', () => {
  it('splits the change in value into money invested and returns', () => {
    const pts = [
      { date: '2026-01-31', value: 1000, invested: 900, estimated: false },
      { date: '2026-06-30', value: 1500, invested: 1350, estimated: false },
    ];
    expect(periodChange(pts)).toEqual({ from: '2026-01-31', value: 500, valuePct: 0.5, invested: 450, returns: 50 });
    expect(periodChange(pts.slice(0, 1))).toBeNull();
  });
});

describe('an incomplete history over the months', () => {
  it('has no value before the first statement and the statement’s units after it', () => {
    const history = portfolioHistory({
      assets: [{ id: 'a', assetClass: 'in_stock' }],
      transactions: [txn('a', '2026-01-10', 'sell', -10, -1000)],
      observations: [{ assetId: 'a', accountRef: 'acct', asOf: '2026-02-15', units: 20 }],
      monthPrices: [mp('a', '2026-01', 100), mp('a', '2026-02', 110)],
      fx: [],
      lastMonth: '2026-02',
    });
    expect(history.map((m) => m.holdings[0].value)).toEqual([null, 2200]);
  });
});
