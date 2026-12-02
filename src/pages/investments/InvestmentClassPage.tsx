import { useCallback, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { format } from 'date-fns';
import { Plus } from 'lucide-react';
import { BalanceRow, FdRow } from '@/components/investments/ManualHoldingRows';
import { useInvestmentActions } from '@/components/investments/investmentActions';
import { BackLink, HoldingRow, LoadError, ReturnsStrip, Stat, statFigure } from '@/components/investments/HoldingParts';
import { HOLDING_NOUN, PRICED, day, plural, rupee } from '@/components/investments/format';
import {
  useCdslCheck,
  useFundPerformance,
  useInvestmentHistory,
  useInvestments,
  type AssetClassView,
  type FundHolding,
} from '@/hooks/useInvestments';
import { CdslClassNotice, TotalsNotes } from '@/components/investments/CdslNotice';
import { useBenchmarkComparison } from '@/hooks/useBenchmarkComparison';
import { BenchmarkPicker, BenchmarkSummary } from '@/components/investments/BenchmarkSummary';
import { FundPerformanceSection } from '@/components/investments/FundPerformance';
import type { ChartView } from '@/lib/chartPeriod';
import { GrowthChart } from '@/components/investments/GrowthChart';
import { leftOutCount, seriesOf } from '@/lib/investmentHistory';
import { xirrSpanDays } from '@/lib/investmentMath';
import { withinPeriod } from '@/lib/chartPeriod';
import { useChartPrefs } from '@/hooks/useChartPrefs';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

function ClassNote({ c }: { c: AssetClassView }) {
  if (c.key === 'fd') return <>Interest accrued to today from each deposit's terms, before TDS</>;
  if (c.key === 'epf') {
    return (
      <>
        Passbook as of <span className="amount text-foreground">{c.holdingsAsOf ? day(c.holdingsAsOf) : 'unknown'}</span>
        {' · '}this year's interest is credited after 31 March · pension is shown, not counted
      </>
    );
  }
  if (c.key === 'bank') return <>Latest balance, entered or read from SMS · in net worth, not in returns</>;
  if (!PRICED.has(c.key)) return null;
  return (
    <>
      {c.key === 'crypto' ? 'Trades as of' : 'Holdings as of'}{' '}
      <span className="amount text-foreground">{c.holdingsAsOf ? day(c.holdingsAsOf) : 'unknown'}</span>
      {' · '}prices as of{' '}
      <span className="amount text-foreground">{c.pricesAsOf ? day(c.pricesAsOf) : 'not fetched yet'}</span>
      {c.oldestPriceDate && c.oldestPriceDate !== c.pricesAsOf && (
        <>
          {' '}
          (oldest <span className="amount">{day(c.oldestPriceDate)}</span>)
        </>
      )}
      {c.key !== 'mutual_fund' && ' · returns are before charges'}
    </>
  );
}

const ADD_LABEL: Partial<Record<AssetClassView['key'], string>> = {
  fd: 'Add deposit',
  bank: 'Add balance',
  epf: 'Balance by hand',
};

export default function InvestmentClassPage() {
  const { classSlug } = useParams();
  const navigate = useNavigate();
  const actions = useInvestmentActions();
  const { view, isLoading, isError, refetch } = useInvestments();
  const [showClosed, setShowClosed] = useState(false);
  const today = format(new Date(), 'yyyy-MM-dd');

  const c = view?.classes.find((x) => x.slug === classSlug);
  const { history, isLoading: historyLoading, isError: historyError } = useInvestmentHistory();
  const prefs = useChartPrefs();
  const members = useMemo(() => new Set(c?.holdings.map((h) => h.assetId) ?? []), [c]);
  const growth = useMemo(
    () =>
      history && view && c && c.key !== 'bank'
        ? seriesOf(history, (h) => members.has(h.assetId), { date: today, holdings: view.holdings })
        : [],
    [history, view, c, members, today],
  );
  const [chartView, setChartView] = useState<ChartView>('investments');
  const inClass = useCallback((h: FundHolding) => members.has(h.assetId), [members]);
  const bench = useBenchmarkComparison(inClass, chartView === 'benchmark', prefs.period, prefs.benchmark);
  const benchView = chartView === 'benchmark' && bench.available;
  const perf = useFundPerformance();
  const cdsl = useCdslCheck();

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-48 bg-muted/20" />
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-16 rounded bg-muted/20" />
        ))}
      </div>
    );
  }
  if (isError && !view) {
    return (
      <>
        <BackLink to="/net-worth" label="Net worth" />
        <LoadError onRetry={() => refetch()} />
      </>
    );
  }
  if (!c) {
    return (
      <div className="py-16 text-center">
        <BackLink to="/net-worth" label="Net worth" />
        <p className="font-medium">Nothing here</p>
        <p className="text-sm text-muted-foreground mt-1">You hold nothing of this kind, or the link is wrong.</p>
      </div>
    );
  }

  const held = c.holdings.filter((h) => h.held);
  const closed = c.holdings.filter((h) => !h.held);
  const noun = HOLDING_NOUN[c.key];
  const rows = [...held, ...(showClosed ? closed : [])];
  const maxValue = rows.reduce((m, h) => Math.max(m, h.value ?? 0), 0);
  const addLabel = ADD_LABEL[c.key];
  const add = () => {
    if (c.key === 'fd') actions.addFd();
    else if (c.key === 'bank' || c.key === 'epf') actions.addBalance(c.key);
  };
  const t = c.totals;

  return (
    <>
      <BackLink to="/net-worth" label="Net worth" />
      <motion.div
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="mb-6 border-b border-border/50 pb-4 flex items-end justify-between gap-4"
      >
        <div>
          <h1 className="text-3xl font-heading font-bold text-foreground leading-none">{c.label}</h1>
          <p className="text-xs font-mono text-muted-foreground mt-2 uppercase tracking-widest">
            {plural(held.length, noun.held)}
          </p>
        </div>
        {addLabel && (
          <button
            onClick={add}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-sm text-muted-foreground hover:text-foreground hover:bg-muted/30 transition-colors shrink-0"
          >
            <Plus className="w-4 h-4" /> {addLabel}
          </button>
        )}
      </motion.div>

      {c.key === 'bank' ? (
        <div className="stat-strip items-stretch mb-3 pb-5 border-b border-border/60">
          <Stat label="Total balance">
            <p className={cn(statFigure, 'text-foreground')}>{rupee(t.cash)}</p>
          </Stat>
        </div>
      ) : (
        <ReturnsStrip
          value={t.value}
          invested={t.invested > 0 ? t.invested : null}
          returns={t.invested > 0 ? t.unrealisedGain : null}
          xirr={t.xirr}
          xirrDays={xirrSpanDays(c.holdings)}
          day={t.dayChange}
        />
      )}
      <p className="mb-6 text-2xs text-muted-foreground">
        <ClassNote c={c} />
      </p>
      <TotalsNotes totals={t} className="-mt-4 mb-6 space-y-1 text-2xs text-muted-foreground" />
      {c.key === 'mutual_fund' && <CdslClassNotice check={cdsl.check} />}

      {c.key !== 'bank' && (
        <GrowthChart
          points={benchView ? (bench.comparison?.points ?? []) : withinPeriod(growth, prefs.period, today)}
          loading={benchView ? bench.isLoading || (!bench.comparison && !bench.error) : historyLoading}
          error={historyError && !history ? 'History could not be loaded. Try again shortly.' : null}
          controls={{
            period: prefs.period,
            onPeriod: prefs.setPeriod,
            view: benchView ? 'benchmark' : 'investments',
            views: bench.available
              ? [
                  { key: 'investments', label: 'Growth' },
                  { key: 'benchmark', label: 'vs Benchmark' },
                ]
              : undefined,
            onView: setChartView,
            isDefault: prefs.isDefault(false),
            onMakeDefault: () => prefs.saveDefault(false),
            saving: prefs.saving,
            saveFailed: !!prefs.saveError,
            picker: benchView ? <BenchmarkPicker value={prefs.benchmark} onChange={prefs.setBenchmark} /> : undefined,
          }}
          benchmarkLabel={bench.comparison?.label}
          summary={
            benchView && bench.comparison ? (
              <BenchmarkSummary comparison={bench.comparison} />
            ) : benchView && bench.error ? (
              <p>{bench.error}</p>
            ) : undefined
          }
          note={
            benchView
              ? undefined
              : leftOutCount(c.holdings, () => true) > 0
                ? `${plural(leftOutCount(c.holdings, () => true), noun.held)} with incomplete history, a balance alone or waiting for a CAS left out of both lines.`
                : undefined
          }
        />
      )}

      {c.key === 'mutual_fund' && (
        <FundPerformanceSection funds={c.holdings} perf={perf.data} loading={perf.isLoading} slug={c.slug} />
      )}

      <section>
        {rows.map((h, i) => {
          const open = () => navigate(`/net-worth/${c.slug}/${h.assetId}`);
          const shell = { holding: h, index: i, maxValue, expanded: false, onToggle: open };
          if (h.kind === 'fd') {
            return <FdRow key={h.assetId} {...shell} onEdit={() => actions.editFd(h)} onClose={(mode) => actions.closeFd(h, mode)} />;
          }
          if (h.kind === 'cash' || h.valueOnly) {
            return (
              <BalanceRow
                key={h.assetId}
                {...shell}
                today={today}
                onAddBalance={() =>
                  actions.addBalance(h.kind === 'cash' ? 'bank' : 'epf', { assetId: h.assetId, name: h.asset.name })
                }
              />
            );
          }
          return <HoldingRow key={h.assetId} holding={h} index={i} maxValue={maxValue} to={`/net-worth/${c.slug}/${h.assetId}`} />;
        })}
        {closed.length > 0 && (
          <button
            onClick={() => setShowClosed((v) => !v)}
            className="mt-3 text-[10px] font-mono uppercase tracking-wider text-primary hover:underline underline-offset-4 transition-colors"
          >
            {showClosed ? 'Hide' : 'Show'} {plural(closed.length, noun.closed)}
          </button>
        )}
      </section>
    </>
  );
}
