/** Fixed deposit figures derived from the deposit's terms. Nothing is stored.
 *
 *  How interest is counted is each bank's own convention, so every deposit
 *  names one from FD_CONVENTIONS. Supporting another bank is one entry there,
 *  checked against a real deposit advice from that bank.
 *  Within any convention: completed periods compound, the broken last period
 *  earns simple interest on the accumulated amount, and a deposit shorter than
 *  the convention's cutoff earns simple interest. Quarterly payout is P x r/4.
 *  Half-yearly and yearly payout are paid as simple interest for the period
 *  and flagged as estimates.
 */

export type FdInterest = 'cumulative' | 'simple' | 'payout';
export type FdFrequency = 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';
export type FdDayBasis = '365' | 'actual';
export type FdOnMaturity = 'pay' | 'renew_principal' | 'renew_all';

export interface FdConvention {
  id: string;
  /** The bank's name, as shown and stored on the deposit. */
  bank: string;
  /** What a completed period earns, compounding or paid out: interest for its actual days, or a flat share of the yearly rate (r/4 a quarter). */
  periodAccrual: 'actual_days' | 'flat';
  /** '365': every year is 365 days. 'actual': days falling in a leap year count over 366. */
  dayBasis: FdDayBasis;
  /** A tenure of fewer days earns simple interest whatever the compounding. */
  simpleBelowDays: number;
  /** Monthly payout at the discounted rate (quarterly interest spread over its months), or like any other period under periodAccrual. */
  monthlyPayout: 'discounted' | 'per_period';
  /** Where the rules come from, and what they were checked against. */
  source: string;
}

export const FD_CONVENTIONS: Record<string, FdConvention> = {
  kotak: {
    id: 'kotak',
    bank: 'Kotak Mahindra Bank',
    periodAccrual: 'actual_days',
    dayBasis: 'actual',
    simpleBelowDays: 181,
    monthlyPayout: 'discounted',
    source:
      'Kotak: 365 days, 366 in a leap calendar year; under 181 days is simple interest; monthly payout is discounted. ' +
      'Matched a 15-month cumulative advice within a rupee.',
  },
};

export interface FdTerms {
  /** yyyy-MM-dd */
  startDate: string;
  /** yyyy-MM-dd */
  maturityDate: string;
  /** Percent a year, e.g. 7.1. */
  ratePercent: number;
  interest: FdInterest;
  /** Compounding for cumulative, payout interval for payout; unused for simple. */
  frequency: FdFrequency;
  convention: FdConvention;
  onMaturity: FdOnMaturity;
}

export interface FdPayout {
  /** yyyy-MM-dd */
  date: string;
  /** Rupees. */
  amount: number;
}

export interface FdFigures {
  /** Principal plus interest accrued up to the valuation date, before TDS. Principal alone for payout deposits. */
  accruedValue: number;
  /** What the bank pays on the maturity date, before TDS. Principal alone for payout deposits. */
  maturityAmount: number;
  /** Every scheduled payout, including the last one on the maturity date. Empty unless interest is paid out. */
  payouts: FdPayout[];
  /** Yearly return with compounding (cumulative), or the yearly payout rate (payout, simple). Percent. */
  effectiveRatePercent: number;
  /** A tenure under the convention's cutoff: simple interest whatever the compounding. */
  shortTenure: boolean;
  /** A figure relies on a convention banks differ on: a broken period or half-yearly/yearly payout. */
  estimate: boolean;
}

const FREQUENCIES: readonly FdFrequency[] = ['monthly', 'quarterly', 'half_yearly', 'yearly'];
const MONTHS: Record<FdFrequency, number> = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 };
const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const dayNumber = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / DAY_MS;
};
const isoFromDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const round2 = (v: number) => Math.round(v * 100) / 100;

export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

/** Calendar months later, on the same day of the month or the month's last day. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const total = m - 1 + months;
  const year = y + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return isoFromDay(Date.UTC(year, month, Math.min(d, lastDay)) / DAY_MS);
}

/** Years between two dates on the deposit's day basis. */
export function yearFraction(from: string, to: string, basis: FdDayBasis): number {
  if (to <= from) return 0;
  if (basis === '365') return daysBetween(from, to) / 365;
  let total = 0;
  let cursor = from;
  while (cursor < to) {
    const year = Number(cursor.slice(0, 4));
    const nextYear = `${year + 1}-01-01`;
    const end = nextYear < to ? nextYear : to;
    total += daysBetween(cursor, end) / (isLeap(year) ? 366 : 365);
    cursor = end;
  }
  return total;
}

/** Terms saved before conventions existed carry none; they were entered for Kotak, the first supported bank. */
const LEGACY_CONVENTION = 'kotak';

/** The convention for a stored key. Own keys only, so a name like "constructor" is not found on the prototype. */
export function conventionFor(key: unknown): FdConvention | null {
  const id = key === undefined || key === null ? LEGACY_CONVENTION : key;
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(FD_CONVENTIONS, id) ? FD_CONVENTIONS[id] : null;
}

/** Reads terms as stored in `assets.terms`. Null when anything required is missing or out of range. */
export function parseFdTerms(raw: unknown): FdTerms | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  const startDate = t.start_date;
  const maturityDate = t.maturity_date;
  const rate = Number(t.rate);
  if (typeof startDate !== 'string' || !DATE.test(startDate)) return null;
  if (typeof maturityDate !== 'string' || !DATE.test(maturityDate) || maturityDate <= startDate) return null;
  if (!Number.isFinite(rate) || rate <= 0 || rate > 50) return null;
  const interest = t.interest;
  if (interest !== 'cumulative' && interest !== 'simple' && interest !== 'payout') return null;
  const frequency = FREQUENCIES.includes(t.frequency as FdFrequency) ? (t.frequency as FdFrequency) : 'quarterly';
  const convention = conventionFor(t.convention);
  if (!convention) return null;
  const onMaturity: FdOnMaturity =
    t.on_maturity === 'renew_principal' || t.on_maturity === 'renew_all' ? t.on_maturity : 'pay';
  return { startDate, maturityDate, ratePercent: rate, interest, frequency, convention, onMaturity };
}

export function isShortTenure(terms: FdTerms): boolean {
  return daysBetween(terms.startDate, terms.maturityDate) < terms.convention.simpleBelowDays;
}

/** The discounted yearly rate for monthly payout, as a decimal: a quarter's
 *  interest spread over its three months (Bandhan Bank's published formula,
 *  bandhan.bank.in/term-deposit-interest-rate-calculation-methodology). */
export function discountedMonthlyRate(rate: number): number {
  const i = 1 + rate / 12;
  return ((rate / 4) / (i * i + i + 1)) * 12;
}

/** The last period boundary on or before `date`, and how many whole periods it closes. */
function lastBoundary(start: string, months: number, date: string): { boundary: string; periods: number } {
  let periods = 0;
  let boundary = start;
  for (;;) {
    const next = addMonths(start, (periods + 1) * months);
    if (next > date) return { boundary, periods };
    periods += 1;
    boundary = next;
  }
}

/** Principal plus interest at `date`, for cumulative and simple deposits. */
function accumulated(principal: number, terms: FdTerms, date: string): number {
  const r = terms.ratePercent / 100;
  const at = date < terms.startDate ? terms.startDate : date > terms.maturityDate ? terms.maturityDate : date;
  const basis = terms.convention.dayBasis;
  if (terms.interest === 'simple' || isShortTenure(terms)) {
    return principal * (1 + r * yearFraction(terms.startDate, at, basis));
  }
  const months = MONTHS[terms.frequency];
  const { boundary, periods } = lastBoundary(terms.startDate, months, at);
  let compounded = principal;
  for (let k = 1; k <= periods; k++) {
    const from = addMonths(terms.startDate, (k - 1) * months);
    const to = addMonths(terms.startDate, k * months);
    compounded *=
      1 + (terms.convention.periodAccrual === 'flat' ? (r * months) / 12 : r * yearFraction(from, to, basis));
  }
  return compounded * (1 + r * yearFraction(boundary, at, basis));
}

function payoutSchedule(principal: number, terms: FdTerms): { payouts: FdPayout[]; broken: boolean } {
  const r = terms.ratePercent / 100;
  const months = MONTHS[terms.frequency];
  const { convention } = terms;
  // The discount spreads a compounding quarter over its months, so it does not
  // apply to a deposit short enough to earn simple interest.
  const discounted =
    terms.frequency === 'monthly' && convention.monthlyPayout === 'discounted' && !isShortTenure(terms);
  const periodInterest = (from: string, to: string) =>
    discounted
      ? (principal * discountedMonthlyRate(r)) / 12
      : convention.periodAccrual === 'actual_days' || isShortTenure(terms)
        ? principal * r * yearFraction(from, to, convention.dayBasis)
        : (principal * r * months) / 12;
  const payouts: FdPayout[] = [];
  let broken = false;
  let previous = terms.startDate;
  for (let k = 1; previous < terms.maturityDate; k++) {
    const boundary = addMonths(terms.startDate, k * months);
    if (boundary <= terms.maturityDate) {
      payouts.push({ date: boundary, amount: round2(periodInterest(previous, boundary)) });
      previous = boundary;
    } else {
      const tail = principal * r * yearFraction(previous, terms.maturityDate, terms.convention.dayBasis);
      if (tail > 0) payouts.push({ date: terms.maturityDate, amount: round2(tail) });
      broken = true;
      break;
    }
  }
  return { payouts, broken };
}

export function fdFigures(principal: number, terms: FdTerms, asOf: string): FdFigures {
  const r = terms.ratePercent / 100;
  const shortTenure = isShortTenure(terms);

  if (terms.interest === 'payout') {
    const { payouts, broken } = payoutSchedule(principal, terms);
    const yearly =
      terms.frequency === 'monthly' && terms.convention.monthlyPayout === 'discounted' && !shortTenure
        ? discountedMonthlyRate(r)
        : r;
    return {
      accruedValue: round2(principal),
      maturityAmount: round2(principal),
      payouts,
      effectiveRatePercent: yearly * 100,
      shortTenure,
      estimate: broken || terms.frequency === 'half_yearly' || terms.frequency === 'yearly',
    };
  }

  const compounds = terms.interest === 'cumulative' && !shortTenure;
  const periodsPerYear = 12 / MONTHS[terms.frequency];
  const maturityBoundary = compounds
    ? lastBoundary(terms.startDate, MONTHS[terms.frequency], terms.maturityDate).boundary
    : terms.maturityDate;
  return {
    accruedValue: round2(accumulated(principal, terms, asOf)),
    maturityAmount: round2(accumulated(principal, terms, terms.maturityDate)),
    payouts: [],
    effectiveRatePercent: compounds ? (Math.pow(1 + r / periodsPerYear, periodsPerYear) - 1) * 100 : r * 100,
    shortTenure,
    estimate: compounds && maturityBoundary !== terms.maturityDate,
  };
}
