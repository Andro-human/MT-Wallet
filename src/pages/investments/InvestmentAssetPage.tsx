import { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { format } from 'date-fns';
import { BalanceRow, FdRow } from '@/components/investments/ManualHoldingRows';
import { useInvestmentActions } from '@/components/investments/investmentActions';
import { BackLink, HoldingFacts, Ledger, LoadError, ReturnsStrip } from '@/components/investments/HoldingParts';
import { unitPlaces } from '@/components/investments/format';
import { useCdslCheck, useFundPerformance, useInvestmentHistory, useInvestments } from '@/hooks/useInvestments';
import { FundStanding } from '@/components/investments/FundPerformance';
import { CdslFundNotice } from '@/components/investments/CdslNotice';
import { GrowthChart } from '@/components/investments/GrowthChart';
import { seriesOf } from '@/lib/investmentHistory';
import { xirrSpanDays } from '@/lib/investmentMath';
import { withinPeriod } from '@/lib/chartPeriod';
import { useChartPrefs } from '@/hooks/useChartPrefs';
import { Skeleton } from '@/components/ui/skeleton';

export default function InvestmentAssetPage() {
  const { classSlug, assetId } = useParams();
  const actions = useInvestmentActions();
  const { view, isLoading, isError, refetch } = useInvestments();
  const today = format(new Date(), 'yyyy-MM-dd');

  const c = view?.classes.find((x) => x.slug === classSlug);
  const h = c?.holdings.find((x) => x.assetId === assetId);
  const { history, isLoading: historyLoading, isError: historyError } = useInvestmentHistory();
  const prefs = useChartPrefs();
  const perf = useFundPerformance();
  const cdsl = useCdslCheck();
  const charted = !!h && h.kind !== 'cash' && !h.valueOnly && !h.incompleteHistory && !h.awaitingCas;
  const growth = useMemo(
    () =>
      history && view && charted
        ? seriesOf(history, (x) => x.assetId === assetId, { date: today, holdings: view.holdings })
        : [],
    [history, view, charted, assetId, today],
  );

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-64 bg-muted/20" />
        <Skeleton className="h-20 rounded bg-muted/20" />
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-7 rounded bg-muted/20" />
        ))}
      </div>
    );
  }
  if (isError && !view) {
    return (
      <>
        <BackLink to={c ? `/net-worth/${c.slug}` : '/net-worth'} label={c ? c.label : 'Net worth'} />
        <LoadError onRetry={() => refetch()} />
      </>
    );
  }
  if (!c || !h) {
    return (
      <div className="py-16 text-center">
        <BackLink to={c ? `/net-worth/${c.slug}` : '/net-worth'} label={c ? c.label : 'Net worth'} />
        <p className="font-medium">Nothing here</p>
        <p className="text-sm text-muted-foreground mt-1">This holding no longer exists, or the link is wrong.</p>
      </div>
    );
  }

  const manual = h.kind === 'fd' || h.kind === 'cash' || h.valueOnly;
  const chart = (
    <GrowthChart
      points={withinPeriod(growth, prefs.period, today)}
      loading={historyLoading}
      error={historyError && !history ? 'History could not be loaded. Try again shortly.' : null}
      controls={{
        period: prefs.period,
        onPeriod: prefs.setPeriod,
        isDefault: prefs.isDefault(false),
        onMakeDefault: () => prefs.saveDefault(false),
        saving: prefs.saving,
        saveFailed: !!prefs.saveError,
      }}
    />
  );
  const counted = !h.incompleteHistory && !h.valueOnly && !h.awaitingCas;

  return (
    <>
      <BackLink to={`/net-worth/${c.slug}`} label={c.label} />
      <motion.div
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="mb-6 border-b border-border/50 pb-4"
      >
        <h1 className="text-3xl font-heading font-bold text-foreground leading-tight">{h.asset.name}</h1>
        {h.asset.ticker && h.asset.ticker !== h.asset.name && (
          <p className="text-xs font-mono text-muted-foreground mt-2 uppercase tracking-widest">{h.asset.ticker}</p>
        )}
      </motion.div>

      {manual && charted && chart}

      {manual ? (
        h.kind === 'fd' ? (
          <FdRow
            holding={h}
            index={0}
            maxValue={h.value ?? 0}
            expanded
            onToggle={() => undefined}
            onEdit={() => actions.editFd(h)}
            onClose={(mode) => actions.closeFd(h, mode)}
          />
        ) : (
          <BalanceRow
            holding={h}
            index={0}
            maxValue={h.value ?? 0}
            expanded
            onToggle={() => undefined}
            today={today}
            onAddBalance={() =>
              actions.addBalance(h.kind === 'cash' ? 'bank' : 'epf', { assetId: h.assetId, name: h.asset.name })
            }
          />
        )
      ) : (
        <>
          <ReturnsStrip
            value={h.value}
            invested={counted && h.held ? h.invested : null}
            returns={counted && h.held ? h.unrealisedGain : null}
            xirr={counted ? h.xirr : null}
            xirrDays={xirrSpanDays([h])}
            day={h.held ? h.dayChange : null}
          />
          <div className="mb-8">
            <HoldingFacts holding={h} showDay={false} />
          </div>
          {h.asset.asset_class === 'mutual_fund' && <CdslFundNotice check={cdsl.check} assetId={h.assetId} />}
          {charted && chart}
          {h.asset.asset_class === 'mutual_fund' && h.asset.amfi_code && (
            <FundStanding perf={perf.data?.get(h.asset.amfi_code)} loading={perf.isLoading} />
          )}
          <section>
            <h2 className="text-2xs font-mono uppercase tracking-widest text-muted-foreground border-b border-border/60 pb-1.5 mb-1">
              Transactions
            </h2>
            <Ledger rows={h.ledger} places={unitPlaces(h.asset.asset_class)} />
          </section>
        </>
      )}
    </>
  );
}
