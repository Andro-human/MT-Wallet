import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { format } from 'date-fns';
import { Plus } from 'lucide-react';
import { BalanceRow, FdRow } from '@/components/investments/ManualHoldingRows';
import { useInvestmentActions } from '@/components/investments/investmentActions';
import { BackLink, HoldingRow, ReturnsStrip, Stat, statFigure } from '@/components/investments/HoldingParts';
import { HOLDING_NOUN, PRICED, day, plural, rupee } from '@/components/investments/format';
import { useInvestmentHistory, useInvestments, type AssetClassView } from '@/hooks/useInvestments';
import { GrowthChart } from '@/components/investments/GrowthChart';
import { leftOutCount, seriesOf } from '@/lib/investmentHistory';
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
  const { view, isLoading } = useInvestments();
  const [showClosed, setShowClosed] = useState(false);
  const today = format(new Date(), 'yyyy-MM-dd');

  const c = view?.classes.find((x) => x.slug === classSlug);
  const { history, isLoading: historyLoading } = useInvestmentHistory();
  const prefs = useChartPrefs();
  const members = useMemo(() => new Set(c?.holdings.map((h) => h.assetId) ?? []), [c]);
  const growth = useMemo(
    () =>
      history && view && c && c.key !== 'bank'
        ? seriesOf(history, (h) => members.has(h.assetId), { date: today, holdings: view.holdings })
        : [],
    [history, view, c, members, today],
  );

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
  if (!c) {
    return (
      <div className="py-16 text-center">
        <BackLink to="/investments" label="Net worth" />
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
      <BackLink to="/investments" label="Net worth" />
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
          day={t.dayChange}
        />
      )}
      <p className="mb-6 text-2xs text-muted-foreground">
        <ClassNote c={c} />
      </p>

      {c.key !== 'bank' && (
        <GrowthChart
          points={withinPeriod(growth, prefs.period, today)}
          loading={historyLoading}
          controls={{
            period: prefs.period,
            onPeriod: prefs.setPeriod,
            isDefault: prefs.isDefault(false),
            onMakeDefault: () => prefs.saveDefault(false),
            saving: prefs.saving,
          }}
          note={
            leftOutCount(c.holdings, () => true) > 0
              ? `${plural(leftOutCount(c.holdings, () => true), noun.held)} with incomplete history or a balance alone left out of both lines.`
              : undefined
          }
        />
      )}

      <section>
        {rows.map((h, i) => {
          const open = () => navigate(`/investments/${c.slug}/${h.assetId}`);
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
          return <HoldingRow key={h.assetId} holding={h} index={i} maxValue={maxValue} to={`/investments/${c.slug}/${h.assetId}`} />;
        })}
        {closed.length > 0 && (
          <button
            onClick={() => setShowClosed((v) => !v)}
            className="mt-3 text-[10px] font-mono uppercase tracking-wider text-primary/70 hover:text-primary transition-colors"
          >
            {showClosed ? 'Hide' : 'Show'} {plural(closed.length, noun.closed)}
          </button>
        )}
      </section>
    </>
  );
}
