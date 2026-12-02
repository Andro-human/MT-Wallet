import { describe, it, expect } from 'vitest';
import {
  cdslEstimates,
  CDSL_ACCOUNT,
  type CdslHoldingRecord,
  type CdslMovementRecord,
  type CdslStatementRecord,
  type EstimateFund,
} from '@/lib/cdslEstimates';
import { computePortfolio, type LedgerTxn } from '@/lib/investmentMath';

const A = 'INF000A01AA1';
const B = 'INF000B01BB2';
const DEMAT = 'acct-1';

const statement = (importId: string, periodStart: string, periodEnd: string): CdslStatementRecord => ({ importId, periodStart, periodEnd });
const holding = (importId: string, units: number, isin = A, accountRef = DEMAT): CdslHoldingRecord => ({
  importId,
  accountRef,
  isin,
  securityType: 'mutual_fund',
  units,
});
let ordinal = 0;
const move = (
  importId: string,
  date: string,
  units: number,
  closingUnits: number,
  over: Partial<CdslMovementRecord> = {},
): CdslMovementRecord => ({
  importId,
  accountRef: DEMAT,
  isin: A,
  rowOrdinal: ordinal++,
  date,
  units,
  closingUnits,
  kind: units > 0 ? 'settlement_credit' : 'redemption',
  nav: 20,
  navDate: date,
  ...over,
});
const buy = (date: string, units: number, amount: number, accountRef = 'F1', id = `${date}-${units}`): LedgerTxn => ({
  id,
  assetId: 'fund-a',
  accountRef,
  date,
  type: 'buy',
  units,
  amount,
});
const fund = (ledger: LedgerTxn[], casAsOf: string | null = '2026-10-15', isin = A, assetId = 'fund-a'): EstimateFund => ({
  assetId,
  isin,
  ledger,
  casAsOf,
});

/** CAS to Thu 15 Oct holds 100 units. CDSL: 90 -> +10 (5 Oct, in the CAS) -> +5 (20 Oct) -> +5 (5 Nov). */
function base() {
  const statements = [statement('oct', '2026-10-01', '2026-10-31'), statement('nov', '2026-11-01', '2026-11-30')];
  const holdings = [holding('oct', 105), holding('nov', 110)];
  const movements = [
    move('oct', '2026-10-05', 10, 100),
    move('oct', '2026-10-20', 5, 105, { nav: 20, navDate: '2026-10-19' }),
    move('nov', '2026-11-05', 5, 110, { nav: 21, navDate: '2026-11-04' }),
  ];
  const ledger = [buy('2026-01-10', 90, 900), buy('2026-10-05', 10, 190)];
  return { statements, holdings, movements, ledger };
}

describe('CDSL estimates', () => {
  it('costs the rows after the point where CDSL meets the CAS, dated at their NAV', () => {
    const b = base();
    const out = cdslEstimates({ ...b, funds: [fund(b.ledger)], latestCasEnd: '2026-10-15' });
    expect(out.awaiting.size).toBe(0);
    expect(out.rows.map((r) => [r.date, r.type, r.units, r.amount, r.accountRef, r.estimated?.creditDate])).toEqual([
      ['2026-10-19', 'buy', '5.00000000', '100.00', 'F1', '2026-10-20'],
      ['2026-11-04', 'buy', '5.00000000', '105.00', 'F1', '2026-11-05'],
    ]);
  });

  it('leaves a credit the CAS already has before the cut', () => {
    const b = base();
    const ledger = [...b.ledger, buy('2026-10-19', 5, 100)];
    const out = cdslEstimates({ ...b, funds: [fund(ledger, '2026-10-19')], latestCasEnd: '2026-10-19' });
    expect(out.rows.map((r) => r.estimated?.creditDate)).toEqual(['2026-11-05']);
  });

  it('does nothing when CDSL never meets the CAS, or is not newer than it', () => {
    const b = base();
    const off = [...b.ledger, buy('2026-10-06', 3, 60)];
    expect(cdslEstimates({ ...b, funds: [fund(off)], latestCasEnd: '2026-10-15' })).toEqual({ rows: [], awaiting: new Map() });
    expect(cdslEstimates({ ...b, funds: [fund(b.ledger, '2026-11-30')], latestCasEnd: '2026-11-30' }).rows).toEqual([]);
  });

  it('bridges a month with no statement only when balances carried over unchanged', () => {
    const statements = [statement('sep', '2026-09-01', '2026-09-30'), statement('nov', '2026-11-01', '2026-11-30')];
    const ledger = [buy('2026-01-10', 100, 1000)];
    const quiet = cdslEstimates({
      statements,
      holdings: [holding('sep', 100), holding('nov', 105)],
      movements: [move('nov', '2026-11-05', 5, 105, { navDate: '2026-11-04' })],
      funds: [fund(ledger)],
      latestCasEnd: '2026-10-15',
    });
    expect(quiet.rows.map((r) => r.estimated?.creditDate)).toEqual(['2026-11-05']);

    const moved = cdslEstimates({
      statements,
      holdings: [holding('sep', 100), holding('nov', 110)],
      movements: [move('nov', '2026-11-05', 5, 110)],
      funds: [fund(ledger)],
      latestCasEnd: '2026-10-15',
    });
    expect(moved.rows).toEqual([]);
  });

  it('reads the monthly statement, not an annual one ending the same day', () => {
    const b = base();
    const annual = statement('annual', '2026-04-01', '2026-10-31');
    const out = cdslEstimates({
      ...b,
      statements: [annual, ...b.statements],
      holdings: [...b.holdings, holding('annual', 105)],
      movements: [
        ...b.movements,
        move('annual', '2026-06-05', 20, 90),
        move('annual', '2026-10-05', 10, 100),
        move('annual', '2026-10-20', 5, 105, { navDate: '2026-10-19' }),
      ],
      funds: [fund(b.ledger)],
      latestCasEnd: '2026-10-15',
    });
    expect(out.rows).toHaveLength(2);
  });

  it('costs a redemption at its own day and a fund CDSL alone knows on its own account', () => {
    const statements = [statement('oct', '2026-10-01', '2026-10-31'), statement('nov', '2026-11-01', '2026-11-30')];
    const out = cdslEstimates({
      statements,
      holdings: [holding('oct', 100), holding('nov', 0), holding('nov', 5, B)],
      movements: [
        move('nov', '2026-11-10', -100, 0, { nav: 25, navDate: '2026-11-10' }),
        move('nov', '2026-11-12', 5, 5, { isin: B, nav: 10.123456, navDate: '2026-11-11' }),
      ],
      funds: [fund([buy('2026-01-10', 100, 1000)]), fund([], null, B, 'fund-b')],
      latestCasEnd: '2026-10-15',
    });
    expect(out.rows.map((r) => [r.assetId, r.type, r.date, r.amount, r.accountRef])).toEqual([
      ['fund-a', 'sell', '2026-11-10', '-2500.00', 'F1'],
      ['fund-b', 'buy', '2026-11-11', '50.62', CDSL_ACCOUNT],
    ]);
  });

  it('dates a sale delivered to the broker at the NAV before the delivery', () => {
    const out = cdslEstimates({
      statements: [statement('nov', '2026-11-01', '2026-11-30')],
      holdings: [holding('nov', 60)],
      movements: [move('nov', '2026-11-10', -40, 60, { kind: 'early_payin', nav: 25, navDate: '2026-11-09' })],
      funds: [fund([buy('2026-01-10', 100, 1000)])],
      latestCasEnd: '2026-10-15',
    });
    expect(out.rows.map((r) => [r.type, r.date, r.amount, r.estimated?.creditDate])).toEqual([
      ['sell', '2026-11-09', '-1000.00', '2026-11-10'],
    ]);
  });

  it('waits for the CAS when a row is not a trade, has no NAV, or sells across folios', () => {
    const b = base();
    const other = cdslEstimates({
      ...b,
      movements: [b.movements[0], { ...b.movements[1], kind: 'other' }, b.movements[2]],
      funds: [fund(b.ledger)],
      latestCasEnd: '2026-10-15',
    });
    expect(other.rows).toEqual([]);
    expect(other.awaiting.get('fund-a')).toEqual({
      reason: 'other_movement',
      casUnits: 100,
      casAsOf: '2026-10-15',
      cdslUnits: 110,
      cdslAsOf: '2026-11-30',
    });

    const noNav = cdslEstimates({
      ...b,
      movements: [b.movements[0], b.movements[1], { ...b.movements[2], nav: null, navDate: null }],
      funds: [fund(b.ledger)],
      latestCasEnd: '2026-10-15',
    });
    expect(noNav.awaiting.get('fund-a')?.reason).toBe('no_nav');

    const folios = [buy('2026-01-10', 50, 500, 'F1'), buy('2026-01-11', 50, 500, 'F2')];
    const statements = [statement('nov', '2026-11-01', '2026-11-30')];
    const sells = cdslEstimates({
      statements,
      holdings: [holding('nov', 90)],
      movements: [move('nov', '2026-11-10', -10, 90)],
      funds: [fund(folios)],
      latestCasEnd: '2026-10-15',
    });
    expect(sells.awaiting.get('fund-a')?.reason).toBe('several_folios');
    const buys = cdslEstimates({
      statements,
      holdings: [holding('nov', 110)],
      movements: [move('nov', '2026-11-10', 10, 110, { navDate: '2026-11-09' })],
      funds: [fund(folios)],
      latestCasEnd: '2026-10-15',
    });
    expect(buys.rows.map((r) => r.accountRef)).toEqual([CDSL_ACCOUNT]);
  });

  it('sells from the one folio still holding units, ignoring a closed one', () => {
    const ledger = [
      buy('2026-01-10', 30, 300, 'F0'),
      { ...buy('2026-02-10', -30, -330, 'F0'), type: 'sell' as const },
      buy('2026-03-10', 100, 1000, 'F1'),
    ];
    const out = cdslEstimates({
      statements: [statement('nov', '2026-11-01', '2026-11-30')],
      holdings: [holding('nov', 90)],
      movements: [move('nov', '2026-11-10', -10, 90)],
      funds: [fund(ledger)],
      latestCasEnd: '2026-10-15',
    });
    expect(out.awaiting.size).toBe(0);
    expect(out.rows.map((r) => [r.type, r.accountRef])).toEqual([['sell', 'F1']]);
  });

  it('reads rows across two demat accounts in date order', () => {
    const statements = [statement('nov', '2026-11-01', '2026-11-30')];
    const out = cdslEstimates({
      statements,
      holdings: [holding('nov', 105, A, 'acct-1'), holding('nov', 5, A, 'acct-2')],
      movements: [
        move('nov', '2026-11-03', 5, 105, { accountRef: 'acct-1', navDate: '2026-11-02' }),
        move('nov', '2026-11-01', 5, 5, { accountRef: 'acct-2', rowOrdinal: ordinal + 100, navDate: '2026-10-31' }),
      ],
      funds: [fund([buy('2026-01-10', 100, 1000)], '2026-10-31')],
      latestCasEnd: '2026-10-31',
    });
    expect(out.rows.map((r) => r.estimated?.creditDate)).toEqual(['2026-11-01', '2026-11-03']);
  });

  it('leaves alone a fund CDSL does not hold in demat', () => {
    const b = base();
    const ledger = [buy('2026-01-10', 40, 400)];
    expect(cdslEstimates({ ...b, funds: [fund(ledger, '2026-10-15', B, 'fund-b')], latestCasEnd: '2026-10-15' }).awaiting.size).toBe(0);
    const inFolio = cdslEstimates({
      ...b,
      holdings: [...b.holdings, holding('nov', 40, A, 'folios')],
      funds: [fund(b.ledger)],
      latestCasEnd: '2026-10-15',
    });
    expect(inFolio).toEqual({ rows: [], awaiting: new Map() });
  });
});

describe('portfolio with CDSL estimates', () => {
  const price = { assetId: 'fund-a', date: '2026-11-30', price: 22 };

  it('counts estimated rows in units, invested and totals, but not in the CAS unit check', () => {
    const b = base();
    const est = cdslEstimates({ ...b, funds: [fund(b.ledger)], latestCasEnd: '2026-10-15' });
    const p = computePortfolio({
      transactions: [...b.ledger, ...est.rows],
      prices: [price],
      observations: [{ assetId: 'fund-a', accountRef: 'F1', asOf: '2026-10-15', units: 100 }],
      asOf: '2026-11-30',
    });
    const h = p.holdings[0];
    expect(h.units).toBe(110);
    expect(h.invested).toBe(1295);
    expect(h.unitsMismatch).toBe(false);
    expect(h.estimated).toEqual({ count: 2, amount: 205 });
    expect(p.totals.estimatedAmount).toBe(205);
    expect(p.totals.estimatedCount).toBe(2);
  });

  it('values a fund waiting for the CAS at CDSL units, outside returns', () => {
    const b = base();
    const p = computePortfolio({
      transactions: b.ledger,
      prices: [price, { assetId: 'fund-b', date: '2026-11-30', price: 10 }],
      asOf: '2026-11-30',
      awaitingCas: new Map([
        ['fund-a', { reason: 'no_nav' as const, casUnits: 100, casAsOf: '2026-10-15', cdslUnits: 110, cdslAsOf: '2026-11-30' }],
        ['fund-b', { reason: 'other_movement' as const, casUnits: 0, casAsOf: '2026-10-15', cdslUnits: 5, cdslAsOf: '2026-11-30' }],
      ]),
    });
    const a = p.holdings.find((h) => h.assetId === 'fund-a')!;
    expect([a.units, a.value, a.invested, a.xirr]).toEqual([110, 2420, null, null]);
    expect(p.holdings.find((h) => h.assetId === 'fund-b')?.value).toBe(50);
    expect(p.totals.value).toBe(2470);
    expect(p.totals.invested).toBe(0);
    expect(p.totals.awaitingCasCount).toBe(2);
  });
});
