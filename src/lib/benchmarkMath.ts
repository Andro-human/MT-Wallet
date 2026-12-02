import { xirr, type CashFlow, type Holding } from './investmentMath';
import { counts, leftOutToday, pointOf, type ChartPoint, type FxPoint } from './investmentHistory';

export const BENCHMARK_KEYS = [
  'nifty50',
  'nifty500',
  'midcap150',
  'smallcap250',
  'niftyit',
  'gold',
  'sp500',
  'nasdaq100',
] as const;
export type BenchmarkKey = (typeof BENCHMARK_KEYS)[number];

export interface BenchmarkPrice {
  benchmark: BenchmarkKey;
  /** yyyy-MM-dd */
  date: string;
  price: number;
  currency: string;
}

export const BENCHMARK_LABEL: Record<BenchmarkKey, string> = {
  nifty50: 'Nifty 50',
  nifty500: 'Nifty 500',
  midcap150: 'Nifty Midcap 150',
  smallcap250: 'Nifty Smallcap 250',
  niftyit: 'Nifty IT',
  gold: 'Gold',
  sp500: 'S&P 500',
  nasdaq100: 'Nasdaq 100',
};

/** A benchmark price or rate older than this is not used for a date, unless it is the latest one stored. */
const PRICE_SLACK_DAYS = 10;
const DAY_MS = 86_400_000;
const EPSILON = 1e-9;
const daysBefore = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);

/** The last item on or before `date`, if within PRICE_SLACK_DAYS of it or the newest in the list. */
function usable<T extends { date: string }>(sorted: T[], date: string): T | null {
  const p = lastOnOrBefore(sorted, date);
  if (!p) return null;
  return p.date >= daysBefore(date, PRICE_SLACK_DAYS) || p === sorted[sorted.length - 1] ? p : null;
}

function lastOnOrBefore<T extends { date: string }>(sorted: T[], date: string): T | null {
  let lo = 0;
  let hi = sorted.length - 1;
  let best: T | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid].date <= date) {
      best = sorted[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

/** Rupees per benchmark unit on a date: the last close on or before it, times USD/INR for a dollar index. */
export function benchmarkPricer(prices: BenchmarkPrice[], fx: FxPoint[]): (key: BenchmarkKey, date: string) => number | null {
  const byKey = new Map<BenchmarkKey, BenchmarkPrice[]>();
  for (const p of prices) {
    const list = byKey.get(p.benchmark) ?? [];
    list.push(p);
    byKey.set(p.benchmark, list);
  }
  for (const list of byKey.values()) list.sort((a, b) => a.date.localeCompare(b.date));
  const fxByCurrency = new Map<string, FxPoint[]>();
  for (const r of fx) {
    const list = fxByCurrency.get(r.currency) ?? [];
    list.push(r);
    fxByCurrency.set(r.currency, list);
  }
  for (const list of fxByCurrency.values()) list.sort((a, b) => a.date.localeCompare(b.date));

  return (key, date) => {
    const p = usable(byKey.get(key) ?? [], date);
    if (!p) return null;
    if (p.currency === 'INR') return Number(p.price);
    const rate = usable(fxByCurrency.get(p.currency) ?? [], date);
    return rate ? Number(p.price) * Number(rate.inrPerUnit) : null;
  };
}

/** Each benchmark's first and last stored date. */
export function priceSpans(prices: BenchmarkPrice[]): Map<BenchmarkKey, { first: string; last: string }> {
  const out = new Map<BenchmarkKey, { first: string; last: string }>();
  for (const p of prices) {
    const span = out.get(p.benchmark);
    if (!span) out.set(p.benchmark, { first: p.date, last: p.date });
    else {
      if (p.date < span.first) span.first = p.date;
      if (p.date > span.last) span.last = p.date;
    }
  }
  return out;
}

export interface Snapshot {
  date: string;
  holdings: Holding[];
  estimated?: Set<string>;
}

export interface BenchmarkSeries {
  /** `value` is the portfolio, `invested` carries the benchmark. */
  points: ChartPoint[];
  /** The first date the benchmark could not follow the flows (a sale beyond every pool, or no price). */
  unavailableFrom: string | null;
  portfolioXirr: number | null;
  benchmarkXirr: number | null;
}

/** The same money, on the same days, in the benchmark instead (a public market equivalent).
 *  Flows are pooled per benchmark across holdings, so a switch between two funds cancels. A sale
 *  larger than its own pool (a holding that beat its index) empties it and takes the rest from
 *  the other pools in proportion to their value.
 *  Holdings without a benchmark count at their actual value on both sides. With `rebase`,
 *  both sides start at the portfolio's actual value on the first snapshot, and both XIRRs
 *  cover only the snapshots shown. */
export function benchmarkSeries(input: {
  snapshots: Snapshot[];
  select: (h: Holding) => boolean;
  assign: (h: Holding) => BenchmarkKey | null;
  /** Holdings carrying each one's lifetime flows: today's. */
  flowsFrom: Holding[];
  priceInr: (key: BenchmarkKey, date: string) => number | null;
  rebase: boolean;
}): BenchmarkSeries {
  const leftOut = leftOutToday(input.flowsFrom);
  const scoped = (h: Holding) => input.select(h) && counts(h) && !leftOut.has(h.assetId);
  const snaps = input.snapshots;
  const empty: BenchmarkSeries = {
    points: [],
    unavailableFrom: null,
    portfolioXirr: null,
    benchmarkXirr: null,
  };
  if (snaps.length === 0) return empty;

  const flows = input.flowsFrom
    .filter(scoped)
    .flatMap((h) => h.flows.map((f) => ({ ...f, key: input.assign(h) })))
    .filter((f) => !input.rebase || f.date > snaps[0].date)
    .sort((a, b) => a.date.localeCompare(b.date));

  const actualOf = (s: Snapshot) => pointOf(s.date, s.holdings, scoped, s.estimated).value;
  const pools = new Map<BenchmarkKey, number>();
  let unavailableFrom: string | null = null;
  const fail = (date: string) => {
    if (unavailableFrom === null) unavailableFrom = date;
  };

  if (input.rebase) {
    const first = snaps[0];
    for (const h of first.holdings) {
      const key = input.assign(h);
      if (!key || !scoped(h)) continue;
      const value = h.value ?? (first.estimated?.has(h.assetId) ? (h.invested ?? 0) : 0);
      if (value === 0) continue;
      const price = input.priceInr(key, first.date);
      if (price === null) {
        fail(first.date);
        continue;
      }
      pools.set(key, (pools.get(key) ?? 0) + value / price);
    }
  }

  /** Covers `shortfall` rupees from the pools other than `from`, in proportion to their value. */
  const spill = (from: BenchmarkKey, shortfall: number, date: string) => {
    pools.set(from, 0);
    const others: { key: BenchmarkKey; units: number; price: number }[] = [];
    for (const [key, units] of pools) {
      if (key === from || units < EPSILON) continue;
      const price = input.priceInr(key, date);
      if (price === null) return fail(date);
      others.push({ key, units, price });
    }
    const available = others.reduce((s, o) => s + o.units * o.price, 0);
    if (available + 1e-6 < shortfall) {
      for (const o of others) pools.set(o.key, 0);
      return fail(date);
    }
    const share = shortfall / available;
    for (const o of others) pools.set(o.key, o.units * (1 - share));
  };

  const points: ChartPoint[] = [];
  let next = 0;
  for (const s of snaps) {
    while (next < flows.length && flows[next].date <= s.date) {
      const f = flows[next++];
      if (!f.key) continue;
      const price = input.priceInr(f.key, f.date);
      if (price === null) {
        fail(f.date);
        continue;
      }
      const units = (pools.get(f.key) ?? 0) - f.amount / price;
      pools.set(f.key, units);
      if (units < -EPSILON) spill(f.key, -units * price, f.date);
    }
    const actual = pointOf(s.date, s.holdings, scoped, s.estimated);
    let bench: number | null = 0;
    for (const [key, units] of pools) {
      if (Math.abs(units) < EPSILON) continue;
      const price = input.priceInr(key, s.date);
      if (price === null) {
        fail(s.date);
        bench = null;
        break;
      }
      bench += units * price;
    }
    if (bench !== null) {
      for (const h of s.holdings) {
        if (scoped(h) && !input.assign(h)) bench += h.value ?? (s.estimated?.has(h.assetId) ? (h.invested ?? 0) : 0);
      }
    }
    const shown = unavailableFrom !== null && unavailableFrom <= s.date ? null : bench;
    points.push({
      date: s.date,
      value: actual.value,
      invested: shown === null ? null : Math.round(shown * 100) / 100,
      estimated: actual.estimated,
    });
  }

  const last = points[points.length - 1];
  const opening: CashFlow[] = input.rebase ? [{ date: snaps[0].date, amount: -actualOf(snaps[0]) }] : [];
  const base = [...opening, ...flows.map((f) => ({ date: f.date, amount: f.amount }))];
  const portfolioXirr = xirr([...base, { date: last.date, amount: last.value }]);
  const benchmarkXirr =
    last.invested !== null && unavailableFrom === null ? xirr([...base, { date: last.date, amount: last.invested }]) : null;
  return { points, unavailableFrom, portfolioXirr, benchmarkXirr };
}
