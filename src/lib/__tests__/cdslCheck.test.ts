import { describe, it, expect } from 'vitest';
import { cdslCheck, type CdslFund, type CdslHoldingRow } from '@/lib/cdslCheck';

const row = (isin: string, period_end: string, units: number): CdslHoldingRow => ({ isin, name: `Fund ${isin.slice(-2)}`, period_end, units });
const fund = (isin: string, units: number, casAsOf: string | null = '2026-09-30'): CdslFund => ({
  assetId: `a-${isin}`,
  isin,
  name: `Fund ${isin.slice(-2)}`,
  units,
  casAsOf,
});

describe('CDSL cross-check', () => {
  it('flags funds whose units changed after the last CAS', () => {
    const rows = [row('INF000A01AA1', '2026-10-31', 160.5), row('INF000B01BB2', '2026-10-31', 20)];
    const out = cdslCheck(rows, [fund('INF000A01AA1', 150.5), fund('INF000B01BB2', 20)]);
    expect(out?.asOf).toBe('2026-10-31');
    expect(out?.differs).toEqual([{ assetId: 'a-INF000A01AA1', name: 'Fund A1', recorded: 150.5, cdsl: 160.5, casAsOf: '2026-09-30' }]);
    expect(out?.missing).toEqual([]);
  });

  it('says nothing when the CAS is as new as the statement, or everything matches', () => {
    const rows = [row('INF000A01AA1', '2026-10-31', 160.5)];
    expect(cdslCheck(rows, [fund('INF000A01AA1', 150.5, '2026-11-30')])).toBeNull();
    expect(cdslCheck(rows, [fund('INF000A01AA1', 160.5004)])).toBeNull();
    expect(cdslCheck([], [fund('INF000A01AA1', 1)])).toBeNull();
  });

  it('counts a fund gone from the statement as zero only if an earlier statement listed it', () => {
    const rows = [row('INF000A01AA1', '2026-09-30', 10), row('INF000C01CC3', '2026-10-31', 5)];
    const out = cdslCheck(rows, [fund('INF000A01AA1', 10, '2026-08-31'), fund('INF000D01DD4', 7, '2026-08-31'), fund('INF000C01CC3', 5)]);
    expect(out?.differs.map((d) => [d.assetId, d.cdsl])).toEqual([['a-INF000A01AA1', 0]]);
  });

  it('lists funds the statement holds that are not on record, summed across accounts', () => {
    const rows = [row('INF000E01EE5', '2026-10-31', 3), row('INF000E01EE5', '2026-10-31', 2)];
    expect(cdslCheck(rows, [])?.missing).toEqual([{ isin: 'INF000E01EE5', name: 'Fund E5', units: 5 }]);
  });
});
