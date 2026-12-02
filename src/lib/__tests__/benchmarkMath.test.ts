import { describe, it, expect } from 'vitest';
import { computePortfolio, type LedgerTxn } from '@/lib/investmentMath';
import { benchmarkPricer, benchmarkSeries, priceSpans, type BenchmarkKey, type BenchmarkPrice } from '@/lib/benchmarkMath';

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
const nifty = (pairs: [string, number][]): BenchmarkPrice[] =>
  pairs.map(([date, price]) => ({ benchmark: 'nifty50', date, price, currency: 'INR' }));

function snap(date: string, transactions: LedgerTxn[], prices: Record<string, number>) {
  const assets = [...new Set(transactions.map((t) => t.assetId))].map((id) => ({ id, assetClass: 'mutual_fund' }));
  return {
    date,
    holdings: computePortfolio({
      assets,
      transactions: transactions.filter((t) => t.date <= date),
      prices: Object.entries(prices).map(([assetId, price]) => ({ assetId, date, price })),
      asOf: date,
    }).holdings,
  };
}

describe('benchmark comparison', () => {
  const pricer = benchmarkPricer(nifty([['2026-01-05', 100], ['2026-01-31', 105], ['2026-02-28', 110]]), []);

  it('draws a fund that moves exactly like its benchmark on top of it, with the same XIRR', () => {
    const txns = [txn('a', '2026-01-05', 'buy', 10, 1000)];
    const snaps = [snap('2026-01-31', txns, { a: 105 }), snap('2026-02-28', txns, { a: 110 })];
    const out = benchmarkSeries({ snapshots: snaps, select: () => true, assign: () => 'nifty50', flowsFrom: snaps[1].holdings, priceInr: pricer, rebase: false });
    expect(out.points.map((p) => [p.value, p.invested])).toEqual([
      [1050, 1050],
      [1100, 1100],
    ]);
    expect(out.benchmarkXirr).toBeCloseTo(out.portfolioXirr!, 9);
    expect(out.unavailableFrom).toBeNull();
  });

  it('cancels a switch between two funds on the same benchmark', () => {
    const txns = [
      txn('a', '2026-01-05', 'buy', 10, 1000),
      txn('a', '2026-01-31', 'switch_out', -10, -1050),
      txn('b', '2026-01-31', 'switch_in', 10.5, 1050),
    ];
    const s = snap('2026-02-28', txns, { a: 110, b: 100 });
    const out = benchmarkSeries({ snapshots: [s], select: () => true, assign: () => 'nifty50', flowsFrom: s.holdings, priceInr: pricer, rebase: false });
    expect(out.points[0].invested).toBe(1100);
  });

  it('sells benchmark units for a dividend paid out, and flags a sale the benchmark cannot fund', () => {
    const withDividend = [txn('a', '2026-01-05', 'buy', 10, 1000), txn('a', '2026-01-31', 'dividend_payout', 0, -105)];
    const d = snap('2026-02-28', withDividend, { a: 110 });
    const out = benchmarkSeries({ snapshots: [d], select: () => true, assign: () => 'nifty50', flowsFrom: d.holdings, priceInr: pricer, rebase: false });
    expect(out.points[0].invested).toBe(1100 - 110);

    const bigSale = [txn('a', '2026-01-05', 'buy', 10, 1000), txn('a', '2026-01-31', 'sell', -10, -2000)];
    const s = snap('2026-02-28', bigSale, { a: 110 });
    const flagged = benchmarkSeries({ snapshots: [s], select: () => true, assign: () => 'nifty50', flowsFrom: s.holdings, priceInr: pricer, rebase: false });
    expect(flagged.unavailableFrom).toBe('2026-01-31');
    expect(flagged.points[0].invested).toBeNull();
    expect(flagged.benchmarkXirr).toBeNull();
  });

  it('keeps holdings without a benchmark at their actual value on both sides', () => {
    const txns = [txn('a', '2026-01-05', 'buy', 10, 1000), txn('g', '2026-01-05', 'buy', 5, 500)];
    const s = snap('2026-02-28', txns, { a: 121, g: 130 });
    const out = benchmarkSeries({
      snapshots: [s],
      select: () => true,
      assign: (h) => (h.assetId === 'a' ? 'nifty50' : null),
      flowsFrom: s.holdings,
      priceInr: pricer,
      rebase: false,
    });
    expect(out.points[0]).toMatchObject({ value: 1210 + 650, invested: 1100 + 650 });
  });

  it('starts both lines level when rebased to a period, counting only later flows', () => {
    const txns = [txn('a', '2026-01-05', 'buy', 10, 1000), txn('a', '2026-02-10', 'buy', 1, 108)];
    const p2 = benchmarkPricer(nifty([['2026-01-05', 100], ['2026-01-31', 105], ['2026-02-10', 108], ['2026-02-28', 110]]), []);
    const snaps = [snap('2026-01-31', txns, { a: 120 }), snap('2026-02-28', txns, { a: 120 })];
    const out = benchmarkSeries({ snapshots: snaps, select: () => true, assign: () => 'nifty50', flowsFrom: snaps[1].holdings, priceInr: p2, rebase: true });
    expect(out.points[0]).toMatchObject({ value: 1200, invested: 1200 });
    expect(out.points[1].invested).toBeCloseTo((1200 / 105 + 1) * 110, 1);
  });

  it('leaves a holding out of every snapshot when it is left out today', () => {
    const txns = [txn('a', '2026-01-05', 'buy', 10, 1000), txn('b', '2026-01-05', 'buy', 10, 1000)];
    const past = snap('2026-01-31', txns, { a: 105, b: 300 });
    const today = {
      date: '2026-02-28',
      holdings: computePortfolio({
        assets: [
          { id: 'a', assetClass: 'mutual_fund' },
          { id: 'b', assetClass: 'mutual_fund' },
        ],
        transactions: txns,
        prices: [
          { assetId: 'a', date: '2026-02-28', price: 110 },
          { assetId: 'b', date: '2026-02-28', price: 300 },
        ],
        asOf: '2026-02-28',
        awaitingCas: new Map([['b', { reason: 'no_nav' as const, casUnits: 10, casAsOf: '2026-01-05', cdslUnits: 12, cdslAsOf: '2026-02-28' }]]),
      }).holdings,
    };
    const out = benchmarkSeries({ snapshots: [past, today], select: () => true, assign: () => 'nifty50', flowsFrom: today.holdings, priceInr: pricer, rebase: false });
    expect(out.points.map((p) => [p.value, p.invested])).toEqual([
      [1050, 1050],
      [1100, 1100],
    ]);
    expect(out.benchmarkXirr).toBeCloseTo(out.portfolioXirr!, 9);
  });

  it('prices a dollar benchmark in rupees at the rate on that day', () => {
    const p = benchmarkPricer(
      [{ benchmark: 'sp500', date: '2026-01-05', price: 500, currency: 'USD' }],
      [
        { currency: 'USD', date: '2026-01-02', inrPerUnit: 89 },
        { currency: 'USD', date: '2026-01-06', inrPerUnit: 90 },
      ],
    );
    expect(p('sp500', '2026-01-05')).toBe(500 * 89);
    expect(p('sp500', '2026-01-07')).toBe(500 * 90);
    expect(p('nifty50', '2026-01-05')).toBeNull();
  });

  it('uses a stale price or rate only when it is the newest stored, and none before the first', () => {
    const p = benchmarkPricer(
      [
        { benchmark: 'sp500', date: '2026-01-05', price: 500, currency: 'USD' },
        { benchmark: 'sp500', date: '2026-03-02', price: 520, currency: 'USD' },
      ],
      [{ currency: 'USD', date: '2026-01-02', inrPerUnit: 89 }],
    );
    expect(p('sp500', '2026-02-01')).toBeNull();
    expect(p('sp500', '2026-04-01')).toBe(520 * 89);
    expect(p('sp500', '2026-01-01')).toBeNull();
    const noRates = benchmarkPricer([{ benchmark: 'nasdaq100', date: '2026-01-05', price: 400, currency: 'USD' }], []);
    expect(noRates('nasdaq100', '2026-01-05')).toBeNull();
  });

  it('reads each benchmark\'s first and last date', () => {
    const spans = priceSpans([
      { benchmark: 'midcap150', date: '2026-02-03', price: 1, currency: 'INR' },
      { benchmark: 'midcap150', date: '2026-01-05', price: 1, currency: 'INR' },
      { benchmark: 'nifty50', date: '2026-01-02', price: 1, currency: 'INR' },
    ]);
    expect(spans.get('midcap150')).toEqual({ first: '2026-01-05', last: '2026-02-03' });
    expect(spans.get('nifty50')).toEqual({ first: '2026-01-02', last: '2026-01-02' });
  });
});

describe('benchmark comparison across several indices', () => {
  const two = benchmarkPricer(
    [
      { benchmark: 'midcap150', date: '2026-01-05', price: 100, currency: 'INR' },
      { benchmark: 'midcap150', date: '2026-01-31', price: 140, currency: 'INR' },
      { benchmark: 'midcap150', date: '2026-02-28', price: 140, currency: 'INR' },
      { benchmark: 'nifty50', date: '2026-01-05', price: 100, currency: 'INR' },
      { benchmark: 'nifty50', date: '2026-01-31', price: 100, currency: 'INR' },
      { benchmark: 'nifty50', date: '2026-02-28', price: 110, currency: 'INR' },
    ],
    [],
  );
  const byAsset = (map: Record<string, BenchmarkKey>) => (h: { assetId: string }) => map[h.assetId] ?? null;

  it('takes a sale bigger than its own index side from the other sides, instead of stopping', () => {
    const txns = [
      txn('m', '2026-01-05', 'buy', 1, 100),
      txn('n', '2026-01-05', 'buy', 10, 1000),
      txn('m', '2026-01-31', 'sell', -1, -160),
    ];
    const s = snap('2026-02-28', txns, { n: 100 });
    const out = benchmarkSeries({
      snapshots: [s],
      select: () => true,
      assign: byAsset({ m: 'midcap150', n: 'nifty50' }),
      flowsFrom: s.holdings,
      priceInr: two,
      rebase: false,
    });
    expect(out.unavailableFrom).toBeNull();
    expect(out.points[0].invested).toBeCloseTo((10 - 20 / 100) * 110, 6);
    expect(out.benchmarkXirr).not.toBeNull();
  });

  it('stops only when every index side together cannot cover the sale', () => {
    const txns = [txn('m', '2026-01-05', 'buy', 1, 100), txn('n', '2026-01-05', 'buy', 1, 100), txn('m', '2026-01-31', 'sell', -1, -300)];
    const s = snap('2026-02-28', txns, { n: 100 });
    const out = benchmarkSeries({
      snapshots: [s],
      select: () => true,
      assign: byAsset({ m: 'midcap150', n: 'nifty50' }),
      flowsFrom: s.holdings,
      priceInr: two,
      rebase: false,
    });
    expect(out.unavailableFrom).toBe('2026-01-31');
    expect(out.points[0].invested).toBeNull();
  });

  it('puts every holding with an index into one index when a single one is picked', () => {
    const txns = [txn('m', '2026-01-05', 'buy', 1, 100), txn('n', '2026-01-05', 'buy', 1, 100), txn('g', '2026-01-05', 'buy', 1, 50)];
    const s = snap('2026-02-28', txns, { m: 150, n: 105, g: 60 });
    const category = byAsset({ m: 'midcap150', n: 'nifty50' });
    const single = (h: { assetId: string }) => (category(h) ? ('nifty50' as const) : null);
    const out = benchmarkSeries({ snapshots: [s], select: () => true, assign: single, flowsFrom: s.holdings, priceInr: two, rebase: false });
    expect(out.points[0].invested).toBeCloseTo(2 * 110 + 60, 6);
    const mixed = benchmarkSeries({ snapshots: [s], select: () => true, assign: category, flowsFrom: s.holdings, priceInr: two, rebase: false });
    expect(mixed.points[0].invested).toBeCloseTo(140 + 110 + 60, 6);
  });

  it('values a fully sold index side at nothing even when that index has no price', () => {
    const late = benchmarkPricer(
      [
        { benchmark: 'midcap150', date: '2026-01-05', price: 100, currency: 'INR' },
        { benchmark: 'midcap150', date: '2026-01-31', price: 100, currency: 'INR' },
        { benchmark: 'nifty50', date: '2026-01-05', price: 100, currency: 'INR' },
        { benchmark: 'nifty50', date: '2026-01-31', price: 100, currency: 'INR' },
        { benchmark: 'nifty50', date: '2026-03-13', price: 115, currency: 'INR' },
        { benchmark: 'nifty50', date: '2026-03-31', price: 120, currency: 'INR' },
        { benchmark: 'midcap150', date: '2026-03-31', price: 100, currency: 'INR' },
      ],
      [],
    );
    const txns = [txn('m', '2026-01-05', 'buy', 1, 100), txn('n', '2026-01-05', 'buy', 1, 100), txn('m', '2026-01-31', 'sell', -1, -100)];
    const s = snap('2026-03-15', txns, { n: 115 });
    const out = benchmarkSeries({
      snapshots: [s],
      select: () => true,
      assign: byAsset({ m: 'midcap150', n: 'nifty50' }),
      flowsFrom: s.holdings,
      priceInr: (key, date) => (key === 'midcap150' && date > '2026-02-01' && date < '2026-03-31' ? null : late(key, date)),
      rebase: false,
    });
    expect(out.unavailableFrom).toBeNull();
    expect(out.points[0].invested).toBe(115);
  });
});
