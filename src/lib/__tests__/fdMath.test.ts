import { describe, expect, it } from 'vitest';
import {
  FD_CONVENTIONS,
  addMonths,
  discountedMonthlyRate,
  fdFigures,
  parseFdTerms,
  yearFraction,
  type FdConvention,
  type FdTerms,
} from '../fdMath';

const TEST_CONVENTION: FdConvention = {
  id: 'test',
  bank: 'Example Bank',
  periodAccrual: 'actual_days',
  dayBasis: '365',
  simpleBelowDays: 181,
  monthlyPayout: 'discounted',
  source: 'test',
};

const terms = (over: Partial<FdTerms>): FdTerms => ({
  startDate: '2025-01-01',
  maturityDate: '2026-01-01',
  ratePercent: 7,
  interest: 'cumulative',
  frequency: 'quarterly',
  convention: TEST_CONVENTION,
  onMaturity: 'pay',
  ...over,
});

describe('addMonths', () => {
  it('keeps the day of the month', () => {
    expect(addMonths('2025-01-15', 3)).toBe('2025-04-15');
    expect(addMonths('2025-11-15', 3)).toBe('2026-02-15');
  });

  it('clamps to the last day of a shorter month', () => {
    expect(addMonths('2025-01-31', 1)).toBe('2025-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2025-01-31', 3)).toBe('2025-04-30');
  });
});

describe('yearFraction', () => {
  it('counts every year as 365 days on the 365 basis', () => {
    expect(yearFraction('2027-12-01', '2028-03-01', '365')).toBeCloseTo(91 / 365, 12);
  });

  it('counts days falling in a leap year over 366 on the actual basis', () => {
    expect(yearFraction('2027-12-01', '2028-03-01', 'actual')).toBeCloseTo(31 / 365 + 60 / 366, 12);
  });
});

describe('fdFigures', () => {
  it('compounds a one-year cumulative deposit quarterly (1 lakh at 7% is 1,07,185.90)', () => {
    const f = fdFigures(100000, terms({}), '2026-01-01');
    expect(f.maturityAmount).toBe(107185.9);
    expect(f.accruedValue).toBe(107185.9);
    expect(f.estimate).toBe(false);
    expect(f.effectiveRatePercent).toBeCloseTo(7.1859, 4);
  });

  it('accrues to the valuation date, each completed quarter earning for its actual days', () => {
    const f = fdFigures(100000, terms({}), '2025-07-01');
    expect(f.accruedValue).toBe(103501.36);
  });

  it('adds simple interest on the accumulated amount for the broken last period', () => {
    const f = fdFigures(100000, terms({ maturityDate: '2026-02-05' }), '2026-03-01');
    expect(f.maturityAmount).toBe(107905.36);
    expect(f.accruedValue).toBe(107905.36);
    expect(f.estimate).toBe(true);
  });

  it('pays simple interest on a tenure under 6 months whatever the compounding', () => {
    const f = fdFigures(100000, terms({ ratePercent: 6, maturityDate: '2025-04-01' }), '2025-04-01');
    expect(f.shortTenure).toBe(true);
    expect(f.maturityAmount).toBe(101479.45);
    expect(f.effectiveRatePercent).toBe(6);
  });

  it('pays simple interest for a simple deposit, on the leap-year basis when asked', () => {
    const base = { interest: 'simple' as const, ratePercent: 10, startDate: '2027-12-01', maturityDate: '2028-03-01' };
    expect(fdFigures(100000, terms(base), '2028-03-01').maturityAmount).toBe(102493.15);
    const leapBasis = { ...TEST_CONVENTION, dayBasis: 'actual' as const };
    expect(fdFigures(100000, terms({ ...base, convention: leapBasis }), '2028-03-01').maturityAmount).toBe(102488.66);
  });

  it('pays quarterly interest as P x r / 4 at a flat-accrual bank, keeping value at the principal', () => {
    const flat = { ...TEST_CONVENTION, periodAccrual: 'flat' as const };
    const f = fdFigures(100000, terms({ interest: 'payout', convention: flat }), '2025-08-01');
    expect(f.accruedValue).toBe(100000);
    expect(f.maturityAmount).toBe(100000);
    expect(f.payouts).toEqual([
      { date: '2025-04-01', amount: 1750 },
      { date: '2025-07-01', amount: 1750 },
      { date: '2025-10-01', amount: 1750 },
      { date: '2026-01-01', amount: 1750 },
    ]);
    expect(f.estimate).toBe(false);
  });

  it('pays each quarter for its actual days at an actual-days bank', () => {
    const f = fdFigures(100000, terms({ interest: 'payout' }), '2025-01-01');
    expect(f.payouts.map((p) => p.amount)).toEqual([1726.03, 1745.21, 1764.38, 1764.38]);
  });

  it("pays a deposit under the simple-interest cutoff by each month's days, not the discounted rate", () => {
    const f = fdFigures(100000, terms({ interest: 'payout', frequency: 'monthly', maturityDate: '2025-04-15' }), '2025-01-01');
    expect(f.shortTenure).toBe(true);
    expect(f.payouts[0]).toEqual({ date: '2025-02-01', amount: 594.52 });
    expect(f.effectiveRatePercent).toBeCloseTo(7, 10);
  });

  it('pays monthly interest at the discounted rate', () => {
    const i = 1 + 0.07 / 12;
    expect(discountedMonthlyRate(0.07)).toBeCloseTo((0.0175 / (i * i + i + 1)) * 12, 12);
    const f = fdFigures(100000, terms({ interest: 'payout', frequency: 'monthly' }), '2025-01-01');
    expect(f.payouts).toHaveLength(12);
    expect(f.payouts[0]).toEqual({ date: '2025-02-01', amount: 579.94 });
  });

  it('pays the broken last payout period as simple interest and marks it an estimate', () => {
    const f = fdFigures(100000, terms({ interest: 'payout', maturityDate: '2025-08-01' }), '2025-01-01');
    expect(f.payouts.map((p) => p.date)).toEqual(['2025-04-01', '2025-07-01', '2025-08-01']);
    expect(f.payouts[2].amount).toBe(Math.round(100000 * 0.07 * (31 / 365) * 100) / 100);
    expect(f.estimate).toBe(true);
  });

  it('marks half-yearly and yearly payout as estimates', () => {
    expect(fdFigures(100000, terms({ interest: 'payout', frequency: 'half_yearly' }), '2025-01-01').estimate).toBe(true);
    expect(fdFigures(100000, terms({ interest: 'payout', frequency: 'yearly' }), '2025-01-01').payouts).toEqual([
      { date: '2026-01-01', amount: 7000 },
    ]);
  });
});

describe('bank conventions', () => {
  it('compounds a flat r/4 a quarter for a flat-accrual bank', () => {
    const flat = { ...TEST_CONVENTION, periodAccrual: 'flat' as const };
    expect(fdFigures(100000, terms({ convention: flat }), '2025-07-01').accruedValue).toBe(103530.63);
  });

  it("follows Kotak's rules: actual days, 366 in a leap year", () => {
    const f = fdFigures(
      100000,
      terms({ convention: FD_CONVENTIONS.kotak, startDate: '2027-11-01', maturityDate: '2029-02-01' }),
      '2029-02-01',
    );
    expect(f.maturityAmount).toBe(109077.07);
  });

  it("pays simple interest below Kotak's 181-day cutoff", () => {
    const short = terms({ convention: FD_CONVENTIONS.kotak, startDate: '2028-01-01', maturityDate: '2028-06-29' });
    expect(fdFigures(100000, short, '2028-06-29')).toMatchObject({ shortTenure: true, maturityAmount: 103442.62 });
    const atCutoff = terms({ convention: FD_CONVENTIONS.kotak, startDate: '2028-01-01', maturityDate: '2028-06-30' });
    expect(fdFigures(100000, atCutoff, '2028-06-30').shortTenure).toBe(false);
  });

  it('pays monthly at r/12 for a flat-accrual bank that does not discount', () => {
    const flatMonthly = { ...TEST_CONVENTION, monthlyPayout: 'per_period' as const, periodAccrual: 'flat' as const };
    const f = fdFigures(100000, terms({ interest: 'payout', frequency: 'monthly', convention: flatMonthly }), '2025-01-01');
    expect(f.payouts[0].amount).toBe(583.33);
  });
});

describe('parseFdTerms', () => {
  const stored = {
    bank: 'Example Bank',
    start_date: '2025-01-01',
    maturity_date: '2026-01-01',
    rate: 7,
    interest: 'cumulative',
    frequency: 'monthly',
    convention: 'kotak',
    on_maturity: 'renew_all',
  };

  it('reads stored terms', () => {
    expect(parseFdTerms(stored)).toEqual({
      startDate: '2025-01-01',
      maturityDate: '2026-01-01',
      ratePercent: 7,
      interest: 'cumulative',
      frequency: 'monthly',
      convention: FD_CONVENTIONS.kotak,
      onMaturity: 'renew_all',
    });
  });

  it('defaults the optional fields', () => {
    const { frequency: _f, on_maturity: _o, ...required } = stored;
    expect(parseFdTerms(required)).toMatchObject({ frequency: 'quarterly', onMaturity: 'pay' });
  });

  it('refuses terms that cannot be valued', () => {
    expect(parseFdTerms(null)).toBeNull();
    expect(parseFdTerms({ ...stored, maturity_date: '2024-12-31' })).toBeNull();
    expect(parseFdTerms({ ...stored, rate: 0 })).toBeNull();
    expect(parseFdTerms({ ...stored, interest: 'other' })).toBeNull();
    expect(parseFdTerms({ ...stored, start_date: '1/1/2025' })).toBeNull();
    expect(parseFdTerms({ ...stored, convention: 'unknown_bank' })).toBeNull();
    expect(parseFdTerms({ ...stored, convention: 'constructor' })).toBeNull();
    expect(parseFdTerms({ ...stored, convention: 'toString' })).toBeNull();
  });

  it('reads terms saved before conventions existed as Kotak, the bank they were entered for', () => {
    const { convention: _c, ...legacy } = stored;
    expect(parseFdTerms({ ...legacy, day_basis: '365' })?.convention).toBe(FD_CONVENTIONS.kotak);
  });
});
