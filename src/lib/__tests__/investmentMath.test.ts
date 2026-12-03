import { describe, it, expect } from 'vitest';
import {
  computeHolding,
  computePortfolio,
  latestObservedUnits,
  toScaled,
  unitsDiffer,
  xirr,
  type LatestPrice,
  type LedgerTxn,
} from '@/lib/investmentMath';

let seq = 0;
const txn = (over: Partial<LedgerTxn> & Pick<LedgerTxn, 'date' | 'type'>): LedgerTxn => ({
  id: `t${++seq}`,
  assetId: 'fund-a',
  accountRef: 'folio-1',
  units: null,
  amount: null,
  ...over,
});

const buy = (date: string, units: number, amount: number, over: Partial<LedgerTxn> = {}) =>
  txn({ date, type: 'buy', units, amount, ...over });
const sell = (date: string, units: number, proceeds: number, over: Partial<LedgerTxn> = {}) =>
  txn({ date, type: 'sell', units: -units, amount: -proceeds, ...over });
const duty = (date: string, amount: number, over: Partial<LedgerTxn> = {}) =>
  txn({ date, type: 'tax', rawType: 'STAMP_DUTY_TAX', amount, ...over });

const price = (date: string, value: number, assetId = 'fund-a'): LatestPrice => ({
  assetId,
  date,
  price: value,
});

describe('toScaled', () => {
  it('reads numbers and decimal strings without float drift', () => {
    expect(toScaled(0.1, 8)).toBe(10_000_000n);
    expect(toScaled('123.456', 8)).toBe(12_345_600_000n);
    expect(toScaled('-0.5', 2)).toBe(-50n);
    expect(toScaled(4999.75, 2)).toBe(499_975n);
    expect(toScaled(null, 2)).toBe(0n);
    expect(toScaled('not a number', 2)).toBe(0n);
  });
});

describe('single buy', () => {
  const h = computeHolding('fund-a', [buy('2025-01-01', 100, 5000)], price('2026-01-01', 60));

  it('holds the units at cost and values them at the latest price', () => {
    expect(h.units).toBe(100);
    expect(h.invested).toBe(5000);
    expect(h.value).toBe(6000);
    expect(h.unrealisedGain).toBe(1000);
    expect(h.realisedGain).toBe(0);
    expect(h.incompleteHistory).toBe(false);
  });

  it('dates the terminal value at the price date', () => {
    // 2025-01-01 to 2026-01-01 is exactly 365 days, so 5000 -> 6000 is 20%.
    expect(h.xirr).toBeCloseTo(0.2, 8);
  });
});

describe('SIP buys with stamp duty', () => {
  it('leaves stamp duty out of invested', () => {
    const txns = [
      buy('2025-01-05', 50.123, 4999.75),
      duty('2025-01-05', 0.25),
      buy('2025-02-05', 45.456, 4999.75),
      duty('2025-02-05', 0.25),
      buy('2025-03-05', 41.789, 4999.75),
      duty('2025-03-05', 0.25),
    ];
    const h = computeHolding('fund-a', txns, price('2025-04-01', 120));
    expect(h.units).toBe(137.368);
    expect(h.invested).toBe(14999.25);
    expect(h.value).toBe(16484.16);
    expect(h.unrealisedGain).toBe(1484.91);
  });

  it('sums twelve instalments exactly where floats would drift', () => {
    const txns: LedgerTxn[] = [];
    for (let m = 1; m <= 12; m++) {
      const date = `2025-${String(m).padStart(2, '0')}-10`;
      txns.push(buy(date, 0.1, 33.33), duty(date, 0.01));
    }
    const h = computeHolding('fund-a', txns, null);
    expect(h.units).toBe(1.2);
    expect(h.invested).toBe(399.96);
  });

  it('ignores a duty row of another folio', () => {
    const txns = [buy('2025-01-05', 10, 1000), duty('2025-01-05', 0.05, { accountRef: 'folio-2' })];
    expect(computeHolding('fund-a', txns, null).invested).toBe(1000);
  });
});

describe('stamp duty split across same-day buys', () => {
  it('splits the cash paid in proportion to amount and leaves cost untouched', () => {
    // Duty 0.20 over 3000 and 1000 is 0.15 and 0.05 of cash paid.
    const txns = [
      buy('2025-01-05', 30, 3000),
      buy('2025-01-05', 10, 1000),
      duty('2025-01-05', 0.2),
      sell('2025-06-05', 30, 3300),
    ];
    const h = computeHolding('fund-a', txns, null);
    expect(h.realisedGain).toBe(300);
    expect(h.invested).toBe(1000);
    expect(h.flows.filter((f) => f.amount < 0)).toEqual([
      { date: '2025-01-05', amount: -3000.15 },
      { date: '2025-01-05', amount: -1000.05 },
    ]);
  });

  it('never loses a paisa to rounding', () => {
    const txns = [buy('2025-01-05', 10, 1000), buy('2025-01-05', 10, 1000), duty('2025-01-05', 0.05)];
    const h = computeHolding('fund-a', txns, null);
    expect(h.invested).toBe(2000);
    expect(h.flows.reduce((sum, f) => sum + f.amount, 0)).toBe(-2000.05);
  });

  it('charges the duty to the cash paid, which is what XIRR sees', () => {
    const txns = [buy('2025-01-05', 10, 1000), duty('2025-01-05', 0.05)];
    expect(computeHolding('fund-a', txns, null).flows).toEqual([
      { date: '2025-01-05', amount: -1000.05 },
    ]);
  });
});

describe('two identical same-day buys', () => {
  it('keeps both', () => {
    const txns = [buy('2025-03-03', 12.345, 2500), buy('2025-03-03', 12.345, 2500)];
    const h = computeHolding('fund-a', txns, price('2025-03-10', 210));
    expect(h.units).toBe(24.69);
    expect(h.invested).toBe(5000);
    expect(h.value).toBe(5184.9);
  });
});

describe('partial redemption', () => {
  // Lot A: 100 units costing 10000. Lot B: 100 units costing 12000.
  // Sell 150 for 19500: all of A (10000) + half of B (6000) = 16000.
  // Realised 19500 - 16000 = 3500; left 50 units costing 6000.
  const txns = [
    buy('2025-01-10', 100, 10000),
    duty('2025-01-10', 0.5),
    buy('2025-02-10', 100, 12000),
    duty('2025-02-10', 0.6),
    sell('2025-06-10', 150, 19500),
    txn({ date: '2025-06-10', type: 'tax', rawType: 'STT_TAX', amount: 0.2 }),
  ];
  const h = computeHolding('fund-a', txns, price('2025-07-01', 140));

  it('consumes the oldest lots first', () => {
    expect(h.units).toBe(50);
    expect(h.invested).toBe(6000);
    expect(h.realisedGain).toBe(3500);
  });

  it('keeps realised and unrealised gain apart', () => {
    expect(h.value).toBe(7000);
    expect(h.unrealisedGain).toBe(1000);
  });

  it('does not subtract STT from proceeds that are already net', () => {
    expect(h.flows.find((f) => f.amount > 0)).toEqual({ date: '2025-06-10', amount: 19500 });
  });

  it('gives the same answer whatever order the rows arrive in', () => {
    const shuffled = computeHolding('fund-a', [...txns].reverse(), price('2025-07-01', 140));
    expect(shuffled.invested).toBe(6000);
    expect(shuffled.realisedGain).toBe(3500);
  });
});

describe('full redemption', () => {
  const txns = [buy('2025-01-01', 100, 10000), sell('2026-01-01', 100, 11500)];

  it('leaves no units and no cost but keeps the realised gain', () => {
    const h = computeHolding('fund-a', txns, price('2026-02-01', 120));
    expect(h.units).toBe(0);
    expect(h.invested).toBe(0);
    expect(h.value).toBe(0);
    expect(h.unrealisedGain).toBe(0);
    expect(h.realisedGain).toBe(1500);
    expect(h.xirr).toBeCloseTo(0.15, 8);
  });

  it('still has an XIRR without a price, since nothing is left to value', () => {
    const h = computeHolding('fund-a', txns, null);
    expect(h.value).toBeNull();
    expect(h.xirr).toBeCloseTo(0.15, 8);
  });
});

describe('reversal', () => {
  const base = [
    buy('2025-01-05', 100, 10000),
    buy('2025-02-05', 50, 6000),
    txn({ date: '2025-02-07', type: 'reversal', units: -50, amount: -6000 }),
  ];

  it('removes the newest lot and its cost', () => {
    const h = computeHolding('fund-a', base, null);
    expect(h.units).toBe(100);
    expect(h.invested).toBe(10000);
    expect(h.realisedGain).toBe(0);
    expect(h.incompleteHistory).toBe(false);
  });

  it('returns the money in the cash flows', () => {
    const h = computeHolding('fund-a', base, null);
    expect(h.flows.reduce((s, f) => s + f.amount, 0)).toBe(-10000);
  });

  it('leaves the older lot for a later sale', () => {
    // Had the reversal eaten the oldest units, this sale would cost
    // 5000 + 6000 instead of 10000.
    const h = computeHolding('fund-a', [...base, sell('2025-08-01', 100, 11000)], null);
    expect(h.realisedGain).toBe(1000);
    expect(h.invested).toBe(0);
  });

  it('takes back the purchase it matches, not the newest one', () => {
    const txns = [
      buy('2025-01-05', 100, 10000),
      buy('2025-02-05', 50, 6000),
      txn({ date: '2025-02-07', type: 'reversal', units: -100, amount: -10000 }),
    ];
    const h = computeHolding('fund-a', txns, null);
    expect(h.units).toBe(50);
    expect(h.invested).toBe(6000);
    expect(h.incompleteHistory).toBe(false);
  });

  it('finds a same-day buy even when the reversal row comes first', () => {
    const txns = [
      txn({ date: '2025-02-05', type: 'reversal', units: -50, amount: -6000 }),
      buy('2025-02-05', 50, 6000),
    ];
    const h = computeHolding('fund-a', txns, null);
    expect(h.units).toBe(0);
    expect(h.incompleteHistory).toBe(false);
  });
});

describe('incomplete history', () => {
  const txns = [sell('2025-01-10', 50, 6000), buy('2025-03-10', 100, 13000)];

  it('flags a sell with no matching buys and shows value only', () => {
    const h = computeHolding('fund-a', txns, price('2025-04-01', 140));
    expect(h.incompleteHistory).toBe(true);
    expect(h.units).toBe(50);
    expect(h.value).toBe(7000);
    expect(h.invested).toBeNull();
    expect(h.unrealisedGain).toBeNull();
    expect(h.realisedGain).toBeNull();
    expect(h.xirr).toBeNull();
  });

  it('does not let one folio cover another folio’s sale', () => {
    const h = computeHolding(
      'fund-a',
      [buy('2025-01-01', 100, 10000, { accountRef: 'folio-2' }), sell('2025-02-01', 50, 6000)],
      null,
    );
    expect(h.incompleteHistory).toBe(true);
  });

  it('forgives a shortfall inside the 0.001 unit tolerance', () => {
    const h = computeHolding(
      'fund-a',
      [buy('2025-01-01', 99.9995, 10000), sell('2025-02-01', 100, 11000)],
      null,
    );
    expect(h.incompleteHistory).toBe(false);
    expect(h.realisedGain).toBe(1000);
  });

  it('is excluded from invested, gain and XIRR totals but not from value', () => {
    const p = computePortfolio({
      transactions: [
        ...txns,
        buy('2025-01-01', 100, 100000, { assetId: 'fund-b' }),
      ],
      prices: [price('2025-04-01', 140), price('2026-01-01', 1100, 'fund-b')],
    });
    expect(p.totals.excludedCount).toBe(1);
    expect(p.totals.value).toBe(117000);
    expect(p.totals.invested).toBe(100000);
    expect(p.totals.unrealisedGain).toBe(10000);
    expect(p.totals.xirr).toBeCloseTo(0.1, 8);
  });
});

describe('no price available', () => {
  const txns = [buy('2025-01-01', 100, 10000)];

  it('still reports units and cost, with value, gain and XIRR unknown', () => {
    const h = computeHolding('fund-a', txns, null);
    expect(h.units).toBe(100);
    expect(h.invested).toBe(10000);
    expect(h.value).toBeNull();
    expect(h.unrealisedGain).toBeNull();
    expect(h.xirr).toBeNull();
    expect(h.priceDate).toBeNull();
  });

  it('is counted, left out of invested value, and withholds a portfolio XIRR that would be understated', () => {
    const p = computePortfolio({
      transactions: [...txns, buy('2025-01-01', 10, 1000, { assetId: 'fund-b' })],
      prices: [price('2026-01-01', 110, 'fund-b')],
    });
    expect(p.totals.unpricedCount).toBe(1);
    expect(p.totals.value).toBe(1100);
    expect(p.totals.invested).toBe(1000);
    expect(p.totals.unrealisedGain).toBe(100);
    expect(p.totals.xirr).toBeNull();
  });
});

describe('xirr', () => {
  it('is 10% for 100000 becoming 110000 exactly 365 days later', () => {
    expect(
      xirr([
        { date: '2025-01-01', amount: -100000 },
        { date: '2026-01-01', amount: 110000 },
      ]),
    ).toBeCloseTo(0.1, 8);
  });

  it('matches the closed form for three flows', () => {
    // 600x^2 + 600x - 1000 = 0 with x = 1 / (1 + r).
    const expected = 1200 / (Math.sqrt(2_760_000) - 600) - 1;
    expect(
      xirr([
        { date: '2025-01-01', amount: -1000 },
        { date: '2026-01-01', amount: 600 },
        { date: '2027-01-01', amount: 600 },
      ]),
    ).toBeCloseTo(expected, 8);
  });

  it('annualises a short holding', () => {
    // 1% in 73 days compounds five times a year.
    expect(
      xirr([
        { date: '2025-01-01', amount: -1000 },
        { date: '2025-03-15', amount: 1010 },
      ]),
    ).toBeCloseTo(Math.pow(1.01, 5) - 1, 8);
  });

  it('handles a loss', () => {
    expect(
      xirr([
        { date: '2025-01-01', amount: -1000 },
        { date: '2026-01-01', amount: 800 },
      ]),
    ).toBeCloseTo(-0.2, 8);
  });

  it('is null when it cannot be computed', () => {
    expect(xirr([])).toBeNull();
    expect(xirr([{ date: '2025-01-01', amount: -1000 }])).toBeNull();
    expect(
      xirr([
        { date: '2025-01-01', amount: -1000 },
        { date: '2025-02-01', amount: -1000 },
      ]),
    ).toBeNull();
    expect(
      xirr([
        { date: '2025-01-01', amount: -1000 },
        { date: '2025-02-01', amount: 0 },
      ]),
    ).toBeNull();
  });
});

describe('other transaction types', () => {
  it('treats a switch like a sale on one side and a purchase on the other', () => {
    const p = computePortfolio({
      transactions: [
        buy('2025-01-01', 100, 10000),
        txn({ date: '2025-06-01', type: 'switch_out', units: -100, amount: -12000 }),
        txn({ date: '2025-06-01', type: 'switch_in', units: 60, amount: 12000, assetId: 'fund-b' }),
      ],
      prices: [],
    });
    const a = p.holdings.find((h) => h.assetId === 'fund-a')!;
    const b = p.holdings.find((h) => h.assetId === 'fund-b')!;
    expect(a.realisedGain).toBe(2000);
    expect(a.units).toBe(0);
    expect(b.invested).toBe(12000);
  });

  it('adds a reinvested dividend as a lot without a cash flow', () => {
    const h = computeHolding(
      'fund-a',
      [
        buy('2025-01-01', 100, 10000),
        txn({ date: '2025-03-01', type: 'dividend_reinvest', units: 2, amount: 210 }),
      ],
      null,
    );
    expect(h.units).toBe(102);
    expect(h.invested).toBe(10210);
    expect(h.flows).toHaveLength(1);
  });

  it('counts a paid-out dividend as an inflow, not as realised gain', () => {
    const h = computeHolding(
      'fund-a',
      [
        buy('2025-01-01', 100, 10000),
        txn({ date: '2025-03-01', type: 'dividend_payout', amount: -150 }),
      ],
      null,
    );
    expect(h.dividends).toBe(150);
    expect(h.realisedGain).toBe(0);
    expect(h.flows[1]).toEqual({ date: '2025-03-01', amount: 150 });
  });
});

describe('observed units', () => {
  it('sums each folio’s latest closing balance', () => {
    expect(
      latestObservedUnits([
        { assetId: 'fund-a', accountRef: 'folio-1', asOf: '2025-10-31', units: 90 },
        { assetId: 'fund-a', accountRef: 'folio-1', asOf: '2025-11-30', units: 100 },
        { assetId: 'fund-a', accountRef: 'folio-2', asOf: '2025-11-30', units: '25.5' },
        { assetId: 'fund-a', accountRef: 'folio-3', asOf: '2025-11-30', units: null },
      ]),
    ).toEqual({ units: 125.5, asOf: '2025-11-30', lagDays: 0 });
    expect(latestObservedUnits([])).toBeNull();
  });

  it('compares within 0.001 units', () => {
    expect(unitsDiffer(100, 100.0009)).toBe(false);
    expect(unitsDiffer(100, '100.0011')).toBe(true);
  });

  it('flags a holding whose ledger disagrees with the statement', () => {
    const obs = [{ assetId: 'fund-a', accountRef: 'folio-1', asOf: '2025-11-30', units: 100 }];
    expect(computeHolding('fund-a', [buy('2025-01-01', 100, 10000)], null, obs).unitsMismatch).toBe(false);
    const off = computeHolding('fund-a', [buy('2025-01-01', 98, 9800)], null, obs);
    expect(off.unitsMismatch).toBe(true);
    expect(off.observedUnits).toBe(100);
    expect(off.observedAsOf).toBe('2025-11-30');
  });

  it('has nothing to compare when no statement balance exists', () => {
    const h = computeHolding('fund-a', [buy('2025-01-01', 100, 10000)], null);
    expect(h.observedUnits).toBeNull();
    expect(h.unitsMismatch).toBe(false);
  });
});

describe('portfolio', () => {
  const p = computePortfolio({
    transactions: [
      buy('2025-01-01', 100, 100000),
      buy('2025-01-01', 100, 200000, { assetId: 'fund-b' }),
      buy('2025-01-01', 100, 50000, { assetId: 'fund-c' }),
      sell('2026-01-01', 100, 55000, { assetId: 'fund-c' }),
    ],
    prices: [price('2026-01-01', 1100), price('2026-01-01', 2200, 'fund-b')],
  });

  it('ranks holdings by value', () => {
    expect(p.holdings.map((h) => h.assetId)).toEqual(['fund-b', 'fund-a', 'fund-c']);
  });

  it('totals value, invested and both gains', () => {
    expect(p.totals.value).toBe(330000);
    expect(p.totals.invested).toBe(300000);
    expect(p.totals.unrealisedGain).toBe(30000);
    expect(p.totals.realisedGain).toBe(5000);
    expect(p.totals.excludedCount).toBe(0);
    expect(p.totals.unpricedCount).toBe(0);
  });

  it('computes one XIRR over every flow, redeemed funds included', () => {
    expect(p.totals.xirr).toBeCloseTo(0.1, 8);
  });

  it('is empty for an empty ledger', () => {
    const empty = computePortfolio({ transactions: [], prices: [] });
    expect(empty.holdings).toEqual([]);
    expect(empty.totals.value).toBe(0);
    expect(empty.totals.xirr).toBeNull();
  });
});

describe('charges', () => {
  it('keeps a commission out of invested and gain but pays it in the XIRR', () => {
    const h = computeHolding(
      'fund-a',
      [buy('2025-01-01', 10, 1000), txn({ date: '2025-01-01', type: 'fee', amount: 10 })],
      price('2026-01-01', 110),
    );
    expect(h.invested).toBe(1000);
    expect(h.unrealisedGain).toBe(100);
    expect(h.charges).toBe(10);
    expect(h.flows).toEqual([
      { date: '2025-01-01', amount: -1000 },
      { date: '2025-01-01', amount: -10 },
    ]);
  });

  it('counts a charge on a sell-only day', () => {
    const h = computeHolding('fund-a', [
      buy('2025-01-01', 10, 1000),
      sell('2025-06-01', 10, 1200),
      txn({ date: '2025-06-01', type: 'fee', amount: 15.5 }),
    ], null);
    expect(h.realisedGain).toBe(200);
    expect(h.charges).toBe(15.5);
    expect(h.flows.map((f) => f.amount)).toEqual([-1000, 1200, -15.5]);
  });

  it('pays stamp duty that has no purchase that day to carry it', () => {
    const h = computeHolding('fund-a', [buy('2025-01-01', 10, 1000), duty('2025-01-02', 0.5)], null);
    expect(h.charges).toBe(0.5);
    expect(h.flows.map((f) => f.amount)).toEqual([-1000, -0.5]);
  });

  it('still attaches same-day stamp duty to its purchase', () => {
    const h = computeHolding('fund-a', [buy('2025-01-01', 10, 999.95), duty('2025-01-01', 0.05)], null);
    expect(h.charges).toBe(0.05);
    expect(h.flows).toEqual([{ date: '2025-01-01', amount: -1000 }]);
  });
});

describe('dollar holdings', () => {
  const usd = (over: Partial<LedgerTxn>) => ({ currency: 'USD', assetId: 'nvda', accountRef: 'broker', ...over });
  const usdPrice = (inrPerUnit: number | null): LatestPrice => ({
    assetId: 'nvda',
    date: '2026-01-01',
    price: 110,
    currency: 'USD',
    inrPerUnit,
    rateDate: '2025-12-31',
  });
  const ledger = [
    buy('2025-01-01', 2, 200, usd({ amountInr: 18000 })),
    txn({ date: '2025-01-01', type: 'fee', ...usd({ amount: 1, amountInr: 90 }) }),
  ];

  it('values in rupees at the latest rate and keeps cost at the trade-date rate', () => {
    const h = computeHolding('nvda', ledger, usdPrice(92));
    expect(h.invested).toBe(18000);
    expect(h.value).toBe(20240);
    expect(h.unrealisedGain).toBe(2240);
    expect(h.charges).toBe(90);
    expect(h.fxRate).toBe(92);
    expect(h.fxRateDate).toBe('2025-12-31');
  });

  it('also reports dollar figures', () => {
    const h = computeHolding('nvda', ledger, usdPrice(92));
    expect(h.native).toEqual({ currency: 'USD', invested: 200, value: 220, unrealisedGain: 20 });
  });

  it('runs XIRR on rupee flows', () => {
    const h = computeHolding('nvda', ledger, usdPrice(92));
    expect(h.flows.map((f) => f.amount)).toEqual([-18000, -90]);
  });

  it('has no rupee value without an exchange rate, and is counted as unpriced', () => {
    const h = computeHolding('nvda', ledger, usdPrice(null));
    expect(h.value).toBeNull();
    expect(h.native?.value).toBe(220);
    const p = computePortfolio({ transactions: ledger, prices: [usdPrice(null)] });
    expect(p.totals.value).toBe(0);
    expect(p.totals.unpricedCount).toBe(1);
    expect(p.totals.xirr).toBeNull();
  });

  it('adds to rupee holdings in rupees', () => {
    const p = computePortfolio({
      transactions: [...ledger, buy('2025-01-01', 100, 5000)],
      prices: [usdPrice(92), price('2026-01-01', 60)],
    });
    expect(p.totals.value).toBe(26240);
    expect(p.totals.invested).toBe(23000);
  });

  it('leaves rupee holdings without dollar figures', () => {
    const h = computeHolding('fund-a', [buy('2025-01-01', 100, 5000)], price('2026-01-01', 60));
    expect(h.native).toBeNull();
    expect(h.fxRate).toBeNull();
  });
});

describe('observed units with a lagging source', () => {
  const obs = (units: number, asOf: string, lagDays?: number) => [
    { assetId: 'fund-a', accountRef: 'folio-1', asOf, units, lagDays },
  ];
  const ledger = [buy('2026-11-01', 10, 1000), buy('2026-11-30', 2, 200)];

  it('ignores trades after the statement date', () => {
    expect(computeHolding('fund-a', ledger, null, obs(10, '2026-11-29')).unitsMismatch).toBe(false);
  });

  it('accepts a statement that has not caught up with trades inside its lag', () => {
    expect(computeHolding('fund-a', ledger, null, obs(10, '2026-12-01', 3)).unitsMismatch).toBe(false);
    expect(computeHolding('fund-a', ledger, null, obs(12, '2026-12-01', 3)).unitsMismatch).toBe(false);
  });

  it('still flags a statement that disagrees on every day it could reflect', () => {
    expect(computeHolding('fund-a', ledger, null, obs(10, '2026-12-01')).unitsMismatch).toBe(true);
    expect(computeHolding('fund-a', ledger, null, obs(11, '2026-12-01', 3)).unitsMismatch).toBe(true);
  });
});

describe('an incomplete history: sales imported without the purchases before them', () => {
  const short = [buy('2026-03-01', 5, 500), sell('2026-04-01', 15, 1800)];
  const obs = (asOf: string, units: number) => ({ assetId: 'fund-a', accountRef: 'folio-1', asOf, units });

  it('with no statement, has unknown units and no value, stays held, and never counts negative', () => {
    const h = computeHolding('fund-a', short, price('2026-05-01', 120), [], undefined, {
      previousPrice: price('2026-04-30', 118),
      asOf: '2026-05-01',
    });
    expect(h).toMatchObject({ held: true, value: null, units: 0, ledgerUnits: -10, unitsUnknown: true, incompleteHistory: true });
    expect(h.dayChange).toBeNull();
    const { totals } = computePortfolio({
      asOf: '2026-05-01',
      transactions: [...short, buy('2026-03-01', 10, 1000, { assetId: 'fund-b' })],
      prices: [price('2026-05-01', 120), price('2026-05-01', 100, 'fund-b')],
    });
    expect(totals.value).toBe(1000);
    expect(totals.excludedCount).toBe(1);
    expect(totals.excludedNoValueCount).toBe(1);
  });

  it('a dollar holding with unknown units has no dollar value either', () => {
    const usd = short.map((t) => ({ ...t, currency: 'USD', amountInr: Number(t.amount) * 85 }));
    const h = computeHolding('fund-a', usd, { ...price('2026-05-01', 12), currency: 'USD', inrPerUnit: 85 });
    expect(h.value).toBeNull();
    expect(h.native?.value).toBeNull();
  });

  it('with a statement, is valued at its units plus the rows dated after it', () => {
    const later = [...short, sell('2026-04-20', 5, 600)];
    const h = computeHolding('fund-a', later, price('2026-05-01', 120), [obs('2026-04-10', 30)]);
    expect(h).toMatchObject({ held: true, units: 25, value: 3000, ledgerUnits: -15, valuedFromStatement: '2026-04-10', unitsMismatch: false });
    expect(h.invested).toBeNull();
  });

  it('also corrects a partial history whose units stay positive', () => {
    const partial = [buy('2026-01-01', 50, 5000), sell('2026-02-01', 30, 3600), buy('2026-03-01', 50, 5000)];
    const h = computeHolding('fund-a', [sell('2025-12-01', 10, 900), ...partial], price('2026-05-01', 100), [obs('2026-04-01', 120)]);
    expect(h).toMatchObject({ ledgerUnits: 60, units: 120, value: 12000, incompleteHistory: true });
  });

  it('leaves a complete history, and one fully sold, as they were', () => {
    const sold = computeHolding('fund-a', [buy('2026-01-01', 10, 1000), sell('2026-02-01', 10, 1200)], price('2026-05-01', 120));
    expect(sold).toMatchObject({ held: false, units: 0, ledgerUnits: 0, unitsUnknown: false, value: 0, valuedFromStatement: null });
  });

  it('does not report a sold deposit with unreadable terms as having no value', () => {
    const { totals } = computePortfolio({
      asOf: '2026-05-01',
      assets: [{ id: 'fd-1', assetClass: 'fd', terms: { rate: 7 } }],
      transactions: [
        txn({ assetId: 'fd-1', type: 'contribution', date: '2025-01-01', amount: 100000 }),
        txn({ assetId: 'fd-1', type: 'fd_close', date: '2026-01-01', amount: -107000 }),
      ],
      prices: [],
    });
    expect(totals.excludedCount).toBe(1);
    expect(totals.excludedNoValueCount).toBe(0);
  });
});

describe('incomplete history units, account by account', () => {
  const at = (account: string) => ({ accountRef: account });
  const obs = (account: string, asOf: string, units: number) => ({ assetId: 'fund-a', accountRef: account, asOf, units });
  const p = price('2026-05-01', 100);

  it('an account with no statement adds its own ledger units', () => {
    const rows = [buy('2025-01-01', 100, 10000, at('A')), sell('2026-03-01', 10, 1100, at('B'))];
    const h = computeHolding('fund-a', rows, p, [obs('B', '2026-04-10', 30)]);
    expect(h).toMatchObject({ units: 130, value: 13000, unitsUnknown: false, valuedFromStatement: '2026-04-10' });
  });

  it('each incomplete account counts its rows after its own statement', () => {
    const rows = [
      sell('2025-12-01', 5, 500, at('A')),
      sell('2026-03-01', 20, 2000, at('A')),
      sell('2025-12-01', 5, 500, at('B')),
    ];
    const h = computeHolding('fund-a', rows, p, [obs('A', '2026-01-31', 100), obs('B', '2026-04-30', 50)]);
    expect(h).toMatchObject({ units: 130, valuedFromStatement: '2026-04-30' });
  });

  it('a complete account keeps its ledger, and its own statement still flags a mismatch', () => {
    const rows = [buy('2025-01-01', 40, 4000, at('A')), sell('2026-01-01', 10, 1000, at('B'))];
    const differs = computeHolding('fund-a', rows, p, [obs('A', '2026-04-10', 35), obs('B', '2026-04-10', 20)]);
    expect(differs).toMatchObject({ units: 60, unitsMismatch: true });
    const agrees = computeHolding('fund-a', rows, p, [obs('A', '2026-04-10', 40), obs('B', '2026-04-10', 20)]);
    expect(agrees).toMatchObject({ units: 60, unitsMismatch: false });
  });

  it('an account with a statement and no rows still counts', () => {
    const rows = [sell('2026-01-01', 10, 1000, at('A'))];
    const h = computeHolding('fund-a', rows, p, [obs('A', '2026-02-01', 15), obs('C', '2026-02-01', 5)]);
    expect(h.units).toBe(20);
  });

  it('later sales beyond a stale statement make the units unknown, not negative, with no mismatch', () => {
    const rows = [sell('2026-01-01', 5, 500, at('A')), sell('2026-04-20', 15, 1500, at('A'))];
    const h = computeHolding('fund-a', rows, p, [obs('A', '2026-04-10', 10)]);
    expect(h).toMatchObject({ unitsUnknown: true, value: null, held: true, valuedFromStatement: '2026-04-10', unitsMismatch: false });
  });

  it('a positive account cannot hide one whose units are unknown', () => {
    const rows = [buy('2025-01-01', 100, 10000, at('A')), sell('2026-01-01', 30, 3000, at('B'))];
    const h = computeHolding('fund-a', rows, p, [obs('A', '2026-04-10', 100)]);
    expect(h).toMatchObject({ unitsUnknown: true, value: null, valuedFromStatement: null });
  });
});
