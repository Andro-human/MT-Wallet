import { describe, it, expect } from 'vitest';
import { axisTicks, readChartDefaults, withinPeriod } from '@/lib/chartPeriod';

const pts = ['2025-11-30', '2026-05-31', '2026-08-31', '2026-09-30', '2026-10-31', '2026-11-30', '2026-12-02'].map((date) => ({ date }));

describe('chart period', () => {
  it('keeps points from the period’s start to today', () => {
    expect(withinPeriod(pts, '3M', '2026-12-02').map((p) => p.date)).toEqual(['2026-09-30', '2026-10-31', '2026-11-30', '2026-12-02']);
    expect(withinPeriod(pts, '1Y', '2026-12-02')).toHaveLength(6);
    expect(withinPeriod(pts, 'ALL', '2026-12-02')).toHaveLength(7);
  });

  it('keeps at least the last two points', () => {
    expect(withinPeriod(pts.slice(-2), '3M', '2027-06-01')).toHaveLength(2);
    expect(withinPeriod(pts, '3M', '2027-06-01').map((p) => p.date)).toEqual(['2026-11-30', '2026-12-02']);
  });

  it('reads a stored default leniently', () => {
    expect(readChartDefaults({ period: '3Y', view: 'investments' })).toEqual({ period: '3Y', view: 'investments' });
    expect(readChartDefaults({ period: '2W' })).toEqual({ period: '1Y', view: 'net_worth' });
    expect(readChartDefaults(null)).toEqual({ period: '1Y', view: 'net_worth' });
  });
});

describe('axis ticks', () => {
  const months = Array.from({ length: 61 }, (_, i) => `m${i}`);
  it('labels at an even step back from the last date, never more than asked', () => {
    expect(axisTicks(months)).toEqual(['m0', 'm15', 'm30', 'm45', 'm60']);
    expect(axisTicks(months.slice(0, 4))).toEqual(['m0', 'm1', 'm2', 'm3']);
    expect(axisTicks(months.slice(0, 14), 8)).toEqual(['m1', 'm3', 'm5', 'm7', 'm9', 'm11', 'm13']);
    expect(axisTicks(months.slice(0, 7))).toEqual(['m0', 'm2', 'm4', 'm6']);
    for (const n of [9, 13, 25, 37, 61]) expect(axisTicks(months.slice(0, n), 8).length).toBeLessThanOrEqual(8);
  });
});
