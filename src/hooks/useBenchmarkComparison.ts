import { useMemo } from 'react';
import { differenceInCalendarDays, format, parseISO, subDays } from 'date-fns';
import {
  BENCHMARK_LABEL,
  benchmarkPricer,
  benchmarkSeries,
  priceSpans,
  type BenchmarkKey,
  type BenchmarkSeries,
  type Snapshot,
} from '@/lib/benchmarkMath';
import { withinPeriod, type BenchmarkChoice, type ChartPeriod } from '@/lib/chartPeriod';
import { benchmarkFor } from '@/lib/fundVerdict';
import { counts, leftOutToday, pointOf, unpricedOf } from '@/lib/investmentHistory';
import type { Holding } from '@/lib/investmentMath';
import { useBenchmarkPrices, useFundPerformance, useInvestmentHistory, useInvestments, type FundHolding } from './useInvestments';

/** A benchmark is reported stale past this many days without a close (long weekends included). */
const STALE_DAYS = 5;

const KIND: Record<string, [string, string]> = {
  mutual_fund: ['fund', 'funds'],
  in_stock: ['stock', 'stocks'],
  us_stock: ['US stock', 'US stocks'],
  crypto: ['coin', 'coins'],
  fd: ['deposit', 'deposits'],
  epf: ['EPF account', 'EPF accounts'],
};

export interface BenchmarkPart {
  /** Null: counted at actual value on both lines. */
  key: BenchmarkKey | null;
  label: string;
  /** "3 funds, 1 stock" */
  holdings: string;
  count: number;
  value: number;
}

export interface BenchmarkComparison extends BenchmarkSeries {
  label: string;
  /** What each part of today's holdings is measured against, largest first, actual value last. */
  parts: BenchmarkPart[];
  /** Sold holdings' past trades are in the benchmark pools too. */
  includesSold: boolean;
  /** Set when the comparison starts later than the holdings, because an index's history starts later. */
  startsLate: { date: string; label: string } | null;
  /** Benchmarks whose newest close is older than STALE_DAYS. */
  stale: { label: string; days: number }[];
}

function describe(holdings: FundHolding[]): string {
  const byKind = new Map<string, number>();
  for (const h of holdings) byKind.set(h.asset.asset_class, (byKind.get(h.asset.asset_class) ?? 0) + 1);
  return [...byKind]
    .map(([cls, n]) => {
      const [one, many] = KIND[cls] ?? ['holding', 'holdings'];
      return `${n} ${n === 1 ? one : many}`;
    })
    .join(', ');
}

/** The selected holdings against the same money in their benchmarks, for one period. Each holding
 *  goes into its category's index, or with a single index chosen, every holding that has one goes
 *  into that index. `available` says whether any selected holding has a benchmark at all. */
export function useBenchmarkComparison(
  select: (h: FundHolding) => boolean,
  enabled: boolean,
  period: ChartPeriod,
  choice: BenchmarkChoice = 'category',
) {
  const { view } = useInvestments();
  const { history, fx, isLoading: historyLoading } = useInvestmentHistory();
  const perf = useFundPerformance();
  const today = format(new Date(), 'yyyy-MM-dd');

  const byId = useMemo(() => new Map((view?.holdings ?? []).map((h) => [h.assetId, h])), [view]);
  const leftOut = useMemo(() => leftOutToday(view?.holdings ?? []), [view]);
  const scoped = useMemo(
    () => (h: Holding) => {
      const fh = byId.get(h.assetId);
      return !!fh && select(fh) && counts(h) && !leftOut.has(h.assetId);
    },
    [byId, select, leftOut],
  );

  /** Undefined while the holding's fund data is still loading. */
  const categoryOf = useMemo(() => {
    const perfReady = !perf.isLoading;
    return (h: Holding): BenchmarkKey | null | undefined => {
      const fh = byId.get(h.assetId);
      if (!fh) return null;
      if (fh.asset.asset_class === 'mutual_fund' && fh.asset.amfi_code && !perfReady) return undefined;
      const fund = fh.asset.amfi_code ? perf.data?.get(fh.asset.amfi_code) : undefined;
      return benchmarkFor(fh.asset, fund ? (fund.ranked ?? fund.own) : null);
    };
  }, [byId, perf.isLoading, perf.data]);

  const inScope = useMemo(() => (view?.holdings ?? []).filter((h) => scoped(h)), [view, scoped]);
  const pending = inScope.some((h) => categoryOf(h) === undefined);
  const wanted = useMemo(() => {
    const out = new Set<BenchmarkKey>();
    for (const h of inScope) {
      const key = categoryOf(h);
      if (key) out.add(choice === 'category' ? key : choice);
    }
    return out;
  }, [inScope, categoryOf, choice]);

  const firstFlow = useMemo(() => {
    const dates = inScope.filter((h) => categoryOf(h)).flatMap((h) => h.flows.map((f) => f.date));
    return dates.length ? dates.reduce((a, b) => (a < b ? a : b)) : null;
  }, [inScope, categoryOf]);
  const keyList = useMemo(() => [...wanted].sort(), [wanted]);
  const prices = useBenchmarkPrices(
    enabled && !pending ? keyList : [],
    firstFlow ? format(subDays(parseISO(firstFlow), 10), 'yyyy-MM-dd') : null,
  );

  const comparison = useMemo((): BenchmarkComparison | null => {
    if (!enabled || pending || !view || !history || !fx || !prices.data || wanted.size === 0) return null;
    const spans = priceSpans(prices.data);
    const assign = (h: Holding): BenchmarkKey | null => {
      const key = categoryOf(h);
      if (!key) return null;
      const chosen = choice === 'category' ? key : choice;
      return spans.has(chosen) ? chosen : null;
    };

    const all: Snapshot[] = [
      ...history.map((m) => ({
        date: m.date,
        holdings: m.holdings,
        estimated: m.estimated,
      })),
      { date: today, holdings: view.holdings as Holding[], estimated: unpricedOf(view.holdings) },
    ];
    const start = all.findIndex((s) => pointOf(s.date, s.holdings, scoped, s.estimated).value !== 0);
    if (start < 0) return null;
    let from = all.slice(start);
    let startsLate: BenchmarkComparison['startsLate'] = null;
    const used = [...spans.keys()].filter((k) => wanted.has(k));
    const latestStart = used.reduce<BenchmarkKey | null>(
      (a, k) => (!a || spans.get(k)!.first > spans.get(a)!.first ? k : a),
      null,
    );
    if (latestStart && spans.get(latestStart)!.first > from[0].date) {
      const trimmed = from.filter((s) => s.date >= spans.get(latestStart)!.first);
      if (trimmed.length === 0) return null;
      from = trimmed;
      startsLate = {
        date: trimmed[0].date,
        label: BENCHMARK_LABEL[latestStart],
      };
    }
    const snapshots = withinPeriod(from, period, today);
    const series = benchmarkSeries({
      snapshots,
      select: scoped,
      assign,
      flowsFrom: view.holdings,
      priceInr: benchmarkPricer(prices.data, fx),
      rebase: snapshots[0] !== all[start],
    });

    const groups = new Map<BenchmarkKey | null, FundHolding[]>();
    for (const h of view.holdings) {
      if (!h.held || !scoped(h)) continue;
      const key = assign(h);
      groups.set(key, [...(groups.get(key) ?? []), h]);
    }
    const parts: BenchmarkPart[] = [...groups]
      .map(([key, hs]) => ({
        key,
        label: key ? BENCHMARK_LABEL[key] : 'at actual value',
        holdings: describe(hs),
        count: hs.length,
        value: hs.reduce((s, h) => s + (h.value ?? 0), 0),
      }))
      .sort((a, b) => (a.key === null ? 1 : b.key === null ? -1 : b.value - a.value));
    const includesSold = view.holdings.some((h) => !h.held && scoped(h) && assign(h) !== null && h.flows.length > 0);
    const stale = used
      .map((k) => ({
        label: BENCHMARK_LABEL[k],
        days: differenceInCalendarDays(parseISO(today), parseISO(spans.get(k)!.last)),
      }))
      .filter((s) => s.days > STALE_DAYS);
    const label =
      choice !== 'category' ? BENCHMARK_LABEL[choice] : used.length === 1 ? BENCHMARK_LABEL[used[0]] : 'category indices';
    return { ...series, label, parts, includesSold, startsLate, stale };
  }, [enabled, pending, view, history, fx, prices.data, wanted, categoryOf, choice, today, scoped, period]);

  return {
    available: wanted.size > 0 || pending,
    keys: wanted,
    comparison,
    error: perf.error || prices.error ? 'Benchmark data could not be loaded. Try again shortly.' : null,
    isLoading: enabled && (historyLoading || pending || prices.isLoading),
  };
}
