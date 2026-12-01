import { describe, it, expect } from 'vitest';
import { computePortfolio, topMovers, type LatestPrice, type LedgerTxn } from '@/lib/investmentMath';

let seq = 0;
const buy = (assetId: string, date: string, units: number, amount: number): LedgerTxn => ({
  id: `t${++seq}`,
  assetId,
  accountRef: 'acct',
  date,
  type: 'buy',
  units,
  amount,
});
const sell = (assetId: string, date: string, units: number, proceeds: number): LedgerTxn => ({
  id: `t${++seq}`,
  assetId,
  accountRef: 'acct',
  date,
  type: 'sell',
  units: -units,
  amount: -proceeds,
});
const at = (assetId: string, date: string, price: number, over: Partial<LatestPrice> = {}): LatestPrice => ({
  assetId,
  date,
  price,
  ...over,
});

function run(transactions: LedgerTxn[], prices: LatestPrice[], previousPrices: LatestPrice[], asOf = '2026-12-02') {
  return computePortfolio({ transactions, prices, previousPrices, asOf });
}

describe('1D change', () => {
  it('is units held times the price move', () => {
    const p = run([buy('a', '2026-01-10', 10, 1000)], [at('a', '2026-12-01', 120)], [at('a', '2026-11-30', 115)]);
    expect(p.holdings[0].dayChange).toEqual({ amount: 50, base: 1150, since: '2026-11-30' });
  });

  it('counts a buy inside the window at latest price less its cost', () => {
    const p = run(
      [buy('a', '2026-01-10', 10, 1000), buy('a', '2026-12-01', 5, 590)],
      [at('a', '2026-12-01', 120)],
      [at('a', '2026-11-30', 115)],
    );
    expect(p.holdings[0].dayChange).toEqual({ amount: 50 + (600 - 590), base: 1150 + 590, since: '2026-11-30' });
  });

  it('counts a sell inside the window at its proceeds', () => {
    const p = run(
      [buy('a', '2026-01-10', 10, 1000), sell('a', '2026-12-01', 4, 470)],
      [at('a', '2026-12-01', 120)],
      [at('a', '2026-11-30', 115)],
    );
    // 6 × 120 + 470 received − 10 × 115
    expect(p.holdings[0].dayChange?.amount).toBe(720 + 470 - 1150);
  });

  it('leaves out a trade dated after the latest price', () => {
    const p = run(
      [buy('a', '2026-01-10', 10, 1000), buy('a', '2026-12-02', 5, 600)],
      [at('a', '2026-12-01', 120)],
      [at('a', '2026-11-30', 115)],
    );
    expect(p.holdings[0].dayChange?.amount).toBe(50);
  });

  it('values a foreign price at each date’s own rate', () => {
    const p = run(
      [buy('a', '2026-01-10', 2, 16000)],
      [at('a', '2026-12-01', 101, { currency: 'USD', inrPerUnit: 90 })],
      [at('a', '2026-11-28', 100, { currency: 'USD', inrPerUnit: 89 })],
    );
    expect(p.holdings[0].dayChange).toEqual({ amount: 2 * 101 * 90 - 2 * 100 * 89, base: 17800, since: '2026-11-28' });
  });

  it('is withheld when the prices are too far apart, or the latest is stale', () => {
    const txns = [buy('a', '2026-01-10', 10, 1000)];
    expect(run(txns, [at('a', '2026-12-01', 120)], [at('a', '2026-11-25', 115)]).holdings[0].dayChange).toBeNull();
    expect(run(txns, [at('a', '2026-11-20', 120)], [at('a', '2026-11-19', 115)]).holdings[0].dayChange).toBeNull();
    expect(run(txns, [at('a', '2026-12-01', 120)], []).holdings[0].dayChange).toBeNull();
  });

  it('sums into the totals from the earliest window, and ranks movers by rupees', () => {
    const p = run(
      [buy('a', '2026-01-10', 10, 1000), buy('b', '2026-01-10', 100, 1000), buy('c', '2026-01-10', 1, 1000)],
      [at('a', '2026-12-01', 120), at('b', '2026-12-01', 9), at('c', '2026-12-02', 1010)],
      [at('a', '2026-11-30', 115), at('b', '2026-11-28', 10), at('c', '2026-12-01', 1000)],
    );
    expect(p.totals.dayChange).toEqual({ amount: 50 - 100 + 10, base: 1150 + 1000 + 1000, since: '2026-11-28' });
    const { gainers, losers } = topMovers(p.holdings);
    expect(gainers.map((h) => h.assetId)).toEqual(['a', 'c']);
    expect(losers.map((h) => h.assetId)).toEqual(['b']);
  });
});
