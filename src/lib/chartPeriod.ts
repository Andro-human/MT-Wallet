export const CHART_PERIODS = ['3M', '6M', '1Y', '3Y', 'ALL'] as const;
export type ChartPeriod = (typeof CHART_PERIODS)[number];
export const CHART_VIEWS = ['net_worth', 'investments', 'benchmark'] as const;
export type ChartView = (typeof CHART_VIEWS)[number];

/** What the vs Benchmark line puts the money into: each holding's category index, or one index for all. */
export const BENCHMARK_CHOICES = ['category', 'nifty50', 'nifty500', 'sp500', 'nasdaq100'] as const;
export type BenchmarkChoice = (typeof BENCHMARK_CHOICES)[number];

export interface ChartDefaults {
  period: ChartPeriod;
  view: ChartView;
  benchmark: BenchmarkChoice;
}

export const FALLBACK_CHART_DEFAULTS: ChartDefaults = { period: '1Y', view: 'net_worth', benchmark: 'category' };

const MONTHS: Record<Exclude<ChartPeriod, 'ALL'>, number> = { '3M': 3, '6M': 6, '1Y': 12, '3Y': 36 };

/** A stored value read leniently: anything unrecognised falls back. */
export function readChartDefaults(raw: unknown): ChartDefaults {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    period: (CHART_PERIODS as readonly unknown[]).includes(r.period) ? (r.period as ChartPeriod) : FALLBACK_CHART_DEFAULTS.period,
    view: (CHART_VIEWS as readonly unknown[]).includes(r.view) ? (r.view as ChartView) : FALLBACK_CHART_DEFAULTS.view,
    benchmark: (BENCHMARK_CHOICES as readonly unknown[]).includes(r.benchmark)
      ? (r.benchmark as BenchmarkChoice)
      : FALLBACK_CHART_DEFAULTS.benchmark,
  };
}

/** What to store as the defaults: the stored object with these fields replaced, so keys saved elsewhere survive. */
export function defaultsToSave(stored: unknown, next: ChartDefaults): Record<string, unknown> {
  return { ...(stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {}), ...next };
}

/** Points dated on or after `today` less the period. Never fewer than two while two exist. */
export function withinPeriod<P extends { date: string }>(points: P[], period: ChartPeriod, today: string): P[] {
  if (period === 'ALL' || points.length <= 2) return points;
  const [y, m, d] = today.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1 - MONTHS[period], d)).toISOString().slice(0, 10);
  const kept = points.filter((p) => p.date >= start);
  return kept.length >= 2 ? kept : points.slice(-2);
}

/** At most `max` labels at an even step counted back from the last date, so today is always
 *  labelled; the first date is labelled too unless it would sit closer than half a step to the next. */
export function axisTicks(dates: string[], max = 5): string[] {
  if (dates.length <= max) return dates;
  const step = Math.ceil((dates.length - 1) / (max - 1));
  const picked: number[] = [];
  for (let i = dates.length - 1; i >= 0; i -= step) picked.unshift(i);
  if (picked[0] > step / 2 && picked.length < max) picked.unshift(0);
  return picked.map((i) => dates[i]);
}
