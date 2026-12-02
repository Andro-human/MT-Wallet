import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { format } from 'date-fns';
import { ChevronRight, Sprout } from 'lucide-react';
import { BrokerMailStatus } from '@/components/investments/BrokerMailStatus';
import { BalanceRow } from '@/components/investments/ManualHoldingRows';
import { InvestmentToolbar } from '@/components/investments/InvestmentsLayout';
import { useInvestmentActions } from '@/components/investments/investmentActions';
import { DayAmount, LoadError, ReturnsStrip } from '@/components/investments/HoldingParts';
import { HOLDING_NOUN, day, gainTone, percent, plural, rupee, signedRupee, since, xirrPercent } from '@/components/investments/format';
import { GrowthChart } from '@/components/investments/GrowthChart';
import { netWorthSeries, seriesOf } from '@/lib/investmentHistory';
import { withinPeriod } from '@/lib/chartPeriod';
import { useChartPrefs } from '@/hooks/useChartPrefs';
import { useBenchmarkComparison } from '@/hooks/useBenchmarkComparison';
import { BenchmarkPicker, BenchmarkSummary } from '@/components/investments/BenchmarkSummary';
import { CdslTotalsNote } from '@/components/investments/CdslNotice';
import { CLASS_SLUG, useInvestmentHistory, useInvestments, type AssetClassKey, type AssetClassView, type FundHolding } from '@/hooks/useInvestments';
import { topMovers, xirrSpanDays } from '@/lib/investmentMath';
import { useCardDues, useCardDuesHistory } from '@/hooks/useCardDues';
import type { BankAccountInfo } from '@/hooks/useBankAccounts';
import type { CardDue } from '@/lib/cardDues';
import { formatINR } from '@/lib/formatCurrency';
import { PALETTE } from '@/lib/categoryColors';
import { Skeleton } from '@/components/ui/skeleton';

function ClassRow({ c, index, maxValue }: { c: AssetClassView; index: number; maxValue: number }) {
  const held = c.holdings.filter((h) => h.held);
  const t = c.totals;
  const returnsPct = t.invested > 0 ? t.unrealisedGain / t.invested : null;
  const barWidth = maxValue > 0 ? (c.value / maxValue) * 100 : 0;
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index, 12) * 0.02, duration: 0.3 }}
      className="border-b border-border/50 last:border-b-0 py-3.5"
    >
      <Link to={`/net-worth/${c.slug}`} className="group block">
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-heading text-lg font-normal truncate group-hover:text-primary transition-colors">
            {c.label}
          </span>
          <span className="flex items-baseline gap-2 shrink-0">
            <span className="amount text-sm">{rupee(c.value)}</span>
            <ChevronRight className="w-3.5 h-3.5 self-center text-muted-foreground" />
          </span>
        </div>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-2xs text-muted-foreground">
          <span>{plural(held.length, HOLDING_NOUN[c.key].held)}</span>
          {t.invested > 0 && <span className="amount">invested {rupee(t.invested)}</span>}
          {t.invested > 0 && (
            <span className="amount">
              returns{' '}
              <span className={gainTone(t.unrealisedGain)}>
                {signedRupee(t.unrealisedGain)}
                {returnsPct !== null ? ` (${percent(returnsPct)})` : ''}
              </span>
            </span>
          )}
          {t.xirr !== null && t.invested > 0 && <span className="amount">XIRR {xirrPercent(t.xirr)}</span>}
          {t.dayChange && (
            <span className="amount">
              1D <DayAmount change={t.dayChange} />
            </span>
          )}
        </div>
        <div className="mt-2 h-1.5 w-full rounded-full bg-muted/20 overflow-hidden">
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: `${barWidth}%` }}
            transition={{ delay: 0.2, duration: 0.5 }}
            className="h-full rounded-full"
            style={{ backgroundColor: PALETTE[index % PALETTE.length] }}
          />
        </div>
      </Link>
    </motion.div>
  );
}

function MoverList({ title, rows }: { title: string; rows: FundHolding[] }) {
  return (
    <div>
      <h3 className="text-2xs font-mono uppercase tracking-widest text-muted-foreground border-b border-border/60 pb-1.5">
        {title}
      </h3>
      {rows.length === 0 ? (
        <p className="py-2 text-xs text-muted-foreground">None since the last prices</p>
      ) : (
        rows.map((h) => (
          <Link
            key={h.assetId}
            to={`/net-worth/${CLASS_SLUG[h.asset.asset_class as AssetClassKey]}/${h.assetId}`}
            className="group flex items-baseline justify-between gap-3 py-2 border-b border-border/30 last:border-b-0"
          >
            <span className="text-sm truncate group-hover:text-primary transition-colors">{h.asset.name}</span>
            {h.dayChange && <DayAmount change={h.dayChange} className="amount text-xs shrink-0" />}
          </Link>
        ))
      )}
    </div>
  );
}

function CardRow({ due }: { due: CardDue<BankAccountInfo> }) {
  const { card } = due;
  const href = `/transactions?bank=${encodeURIComponent(card.bankName)}&account=${encodeURIComponent(card.accountLast4)}`;
  return (
    <Link to={href} className="group block border-b border-border/50 last:border-b-0 py-3.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-heading text-lg font-normal truncate group-hover:text-primary transition-colors">
          {card.display}
        </span>
        <span className="flex items-baseline gap-2 shrink-0">
          <span className="amount text-sm">{rupee(due.charged)}</span>
          <ChevronRight className="w-3.5 h-3.5 self-center text-muted-foreground" />
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-2xs text-muted-foreground">
        <span>charged this month · {plural(due.count, 'transaction')}</span>
        {card.available && (
          <span className="amount">available limit {formatINR(card.available.value, true)}</span>
        )}
      </div>
    </Link>
  );
}

export default function NetWorthPage() {
  const navigate = useNavigate();
  const actions = useInvestmentActions();
  const { view, isLoading, isError, refetch } = useInvestments();
  const holdings = view?.holdings ?? [];
  const totals = view?.totals;
  const isEmpty = !isLoading && !isError && holdings.length === 0;
  const today = format(new Date(), 'yyyy-MM-dd');

  const investmentClasses = (view?.classes ?? []).filter((c) => c.key !== 'bank');
  const bank = (view?.classes ?? []).find((c) => c.key === 'bank');
  const maxClassValue = investmentClasses.reduce((m, c) => Math.max(m, c.value), 0);
  const bankRows = bank?.holdings ?? [];
  const maxBank = bankRows.reduce((m, h) => Math.max(m, h.value ?? 0), 0);
  const movers = topMovers(holdings);
  const dues = useCardDues();
  const { history, isLoading: historyLoading, isError: historyError } = useInvestmentHistory();
  const growth = useMemo(
    () => (history && view ? seriesOf(history, () => true, { date: today, holdings: view.holdings }) : []),
    [history, view, today],
  );
  const prefs = useChartPrefs();
  const worthView = prefs.view === 'net_worth';
  const duesHistory = useCardDuesHistory(history?.[0]?.month ?? null, worthView);
  const worth = useMemo(
    () =>
      history && view && duesHistory.byMonth && !dues.isLoading
        ? netWorthSeries(history, { date: today, holdings: view.holdings, dues: dues.total }, duesHistory.byMonth)
        : null,
    [history, view, duesHistory.byMonth, dues.isLoading, dues.total, today],
  );
  const bankSince = useMemo(() => {
    const dates = (bank?.holdings ?? []).flatMap((h) => h.balances.map((b) => b.as_of));
    return dates.length ? dates.sort()[0] : null;
  }, [bank]);
  const allInvestments = useCallback(() => true, []);
  const bench = useBenchmarkComparison(allInvestments, prefs.view === 'benchmark', prefs.period, prefs.benchmark);
  const benchView = prefs.view === 'benchmark' && bench.available;
  const chartPoints = benchView
    ? (bench.comparison?.points ?? [])
    : withinPeriod(worthView ? (worth?.points ?? []) : growth, prefs.period, today);
  const chartError = historyError
    ? 'History could not be loaded. Try again shortly.'
    : worthView && !benchView && (duesHistory.isError || dues.isError)
      ? 'Card dues could not be loaded, so net worth over time is not drawn. Try again shortly.'
      : null;
  const chartLoading = benchView
    ? bench.isLoading || (!bench.comparison && bench.available && !bench.error)
    : historyLoading || (worthView && (duesHistory.isLoading || dues.isLoading || !worth));
  const hasCards = dues.cards.length > 0;
  const [showIdleCards, setShowIdleCards] = useState(false);
  const chargedCards = dues.cards.filter((d) => d.charged > 0);
  const idleCards = dues.cards.filter((d) => d.charged <= 0);
  const netWorth = totals ? totals.netWorth - (dues.isError ? 0 : dues.total) : null;
  const today1D = totals?.dayChange ?? null;

  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="mb-6 border-b border-border/50 pb-4 flex items-end justify-between gap-4"
      >
        <div>
          <h1 className="text-3xl font-heading font-bold text-foreground leading-none">Net worth</h1>
          <p className="hidden sm:block text-xs font-mono text-muted-foreground mt-2 uppercase tracking-widest">
            Investments and bank balances, less card dues
          </p>
        </div>
        {!isEmpty && !isError && <InvestmentToolbar />}
      </motion.div>

      <BrokerMailStatus
        className="mb-8"
        usStocks={holdings
          .filter((h) => h.asset.asset_class === 'us_stock')
          .map((h) => ({
            identityKey: h.asset.identity_key,
            label: h.asset.ticker && h.asset.ticker !== h.asset.name ? `${h.asset.ticker} · ${h.asset.name}` : h.asset.name,
          }))}
      />

      {isError ? (
        <LoadError onRetry={() => refetch()} />
      ) : isEmpty ? (
        <div className="text-center py-16">
          <Sprout className="w-10 h-10 mx-auto mb-4 text-muted-foreground/30" />
          <p className="font-medium">No holdings yet</p>
          <p className="text-sm text-muted-foreground mt-1 max-w-sm mx-auto">
            Import a statement and every fund or stock appears here with each trade behind it. Fixed deposits and bank
            balances are added by hand.
          </p>
          <div className="mt-5 flex items-center justify-center">
            <InvestmentToolbar primary />
          </div>
        </div>
      ) : (
        <>
          <section className="mb-6">
            <p className="text-2xs font-mono uppercase tracking-widest text-muted-foreground mb-1">Net worth</p>
            {isLoading || dues.isLoading || !totals || netWorth === null ? (
              <Skeleton className="h-12 w-56 bg-muted/20" />
            ) : (
              <>
                <p className="text-4xl sm:text-5xl font-semibold text-foreground currency-display">{rupee(netWorth)}</p>
                <p className="mt-1.5 text-2xs text-muted-foreground">
                  investments <span className="amount text-foreground">{rupee(totals.value)}</span>
                  {' · '}bank <span className="amount text-foreground">{rupee(totals.cash)}</span>
                  {dues.isError ? (
                    <>{' · '}card dues could not be loaded and are not taken off</>
                  ) : (
                    hasCards && (
                      <>
                        {' · '}card dues <span className="amount text-foreground">−{rupee(dues.total)}</span>
                      </>
                    )
                  )}
                </p>
              </>
            )}
          </section>

          <ReturnsStrip
            loading={isLoading}
            value={totals?.value ?? null}
            invested={totals?.invested ?? null}
            returns={totals?.unrealisedGain ?? null}
            xirr={totals?.xirr ?? null}
            xirrDays={xirrSpanDays(holdings)}
          />

          {!isLoading && totals && (
            <div className="mb-8 space-y-1 text-2xs text-muted-foreground">
              {totals.valueOnlyCount > 0 && (
                <p>
                  {plural(totals.valueOnlyCount, 'balance')} entered by hand{' '}
                  {totals.valueOnlyCount === 1 ? 'counts' : 'count'} toward value only, since a balance alone has no
                  contribution history.
                </p>
              )}
              {totals.excludedCount > 0 && (
                <p>
                  {plural(totals.excludedCount, 'holding')} left out of invested value, returns and XIRR because{' '}
                  {totals.excludedCount === 1 ? 'its' : 'their'} purchase history is incomplete.{' '}
                  {totals.excludedCount === 1 ? 'It still counts' : 'They still count'} toward current value.
                </p>
              )}
              <CdslTotalsNote totals={totals} className="space-y-1" />
              {totals.unpricedCount > 0 && (
                <p>
                  {plural(totals.unpricedCount, 'holding')} without a price yet, left out of current value, invested
                  value and returns until priced. XIRR is withheld.
                </p>
              )}
            </div>
          )}

          {!isLoading && (
            <GrowthChart
              points={chartPoints}
              loading={chartLoading}
              error={chartError}
              controls={{
                period: prefs.period,
                onPeriod: prefs.setPeriod,
                view: benchView || prefs.view !== 'benchmark' ? prefs.view : 'investments',
                views: [
                  { key: 'net_worth', label: 'Net worth' },
                  { key: 'investments', label: 'Investments' },
                  ...(bench.available ? [{ key: 'benchmark' as const, label: 'vs Benchmark' }] : []),
                ],
                onView: prefs.setView,
                isDefault: prefs.isDefault(true),
                onMakeDefault: () => prefs.saveDefault(true),
                saving: prefs.saving,
                picker: benchView ? <BenchmarkPicker value={prefs.benchmark} onChange={prefs.setBenchmark} /> : undefined,
              }}
              note={
                worthView ? (
                  <span className="hidden sm:inline">
                    Each month-end is investments plus bank balances, less that month's card spend. At cost counts
                    investments at what you paid, so the gold band between the lines is your returns.
                    {bankSince && chartPoints.length > 0 && bankSince > chartPoints[0].date && (
                      <> Bank balances count from {day(bankSince)}, the first one entered.</>
                    )}
                  </span>
                ) : undefined
              }
              benchmarkLabel={bench.comparison?.label}
              summary={
                benchView && bench.comparison ? (
                  <BenchmarkSummary comparison={bench.comparison} />
                ) : benchView && bench.error ? (
                  <p>{bench.error}</p>
                ) : undefined
              }
            />
          )}

          {!isLoading && today1D && (
            <section className="mb-10">
              <div className="flex items-baseline justify-between gap-3 border-b border-border/60 pb-1.5">
                <h2 className="text-2xs font-mono uppercase tracking-widest text-muted-foreground">Today</h2>
                <span className="text-2xs font-mono text-muted-foreground">{since(today1D.since)}</span>
              </div>
              <p className="mt-3 text-2xl font-semibold currency-display">
                <DayAmount change={today1D} />
              </p>
              <p className="hidden sm:block mt-0.5 text-2xs text-muted-foreground">
                1D returns on investments: each holding's move since its previous price
              </p>
              <div className="mt-5 grid gap-6 sm:grid-cols-2">
                <MoverList title="Top gainers" rows={movers.gainers} />
                <MoverList title="Top losers" rows={movers.losers} />
              </div>
            </section>
          )}

          {isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-16 rounded bg-muted/20" />
              ))}
            </div>
          ) : (
            <div className="space-y-10">
              {investmentClasses.length > 0 && (
                <section>
                  <div className="flex items-baseline justify-between gap-3 border-b border-border/60 pb-1.5">
                    <h2 className="text-2xs font-mono uppercase tracking-widest text-muted-foreground">Investments</h2>
                    <span className="amount text-sm">{rupee(totals?.value ?? 0)}</span>
                  </div>
                  {investmentClasses.map((c, i) => (
                    <ClassRow key={c.key} c={c} index={i} maxValue={maxClassValue} />
                  ))}
                </section>
              )}

              {bank && (
                <section>
                  <div className="flex items-baseline justify-between gap-3 border-b border-border/60 pb-1.5">
                    <Link
                      to={`/net-worth/${bank.slug}`}
                      className="text-2xs font-mono uppercase tracking-widest text-muted-foreground hover:text-primary transition-colors"
                    >
                      Bank · {plural(bankRows.length, 'account')}
                    </Link>
                    <span className="amount text-sm">{rupee(totals?.cash ?? 0)}</span>
                  </div>
                  {bankRows.map((h, i) => (
                    <BalanceRow
                      key={h.assetId}
                      holding={h}
                      index={i}
                      maxValue={maxBank}
                      expanded={false}
                      onToggle={() => navigate(`/net-worth/${bank.slug}/${h.assetId}`)}
                      today={today}
                      onAddBalance={() => actions.addBalance('bank', { assetId: h.assetId, name: h.asset.name })}
                    />
                  ))}
                </section>
              )}

              <section>
                <div className="flex items-baseline justify-between gap-3 border-b border-border/60 pb-1.5">
                  <h2 className="text-2xs font-mono uppercase tracking-widest text-muted-foreground">
                    Liabilities · {hasCards ? `${plural(chargedCards.length, 'card')} with charges` : 'cards'}
                  </h2>
                  {hasCards && <span className="amount text-sm">{rupee(dues.total)}</span>}
                </div>
                {dues.isError ? (
                  <p className="py-3 text-xs text-muted-foreground">Card dues could not be loaded. Try again shortly.</p>
                ) : hasCards ? (
                  <>
                    {[...chargedCards, ...(showIdleCards ? idleCards : [])].map((d) => (
                      <CardRow key={`${d.card.bankName}|${d.card.accountLast4}`} due={d} />
                    ))}
                    {chargedCards.length === 0 && !showIdleCards && (
                      <p className="py-3 text-xs text-muted-foreground">No card charges yet this month.</p>
                    )}
                    {idleCards.length > 0 && (
                      <button
                        onClick={() => setShowIdleCards((v) => !v)}
                        className="mt-3 text-[10px] font-mono uppercase tracking-wider text-primary/70 hover:text-primary transition-colors"
                      >
                        {showIdleCards ? 'Hide' : 'Show'} {plural(idleCards.length, 'card')} with no charges
                      </button>
                    )}
                    <p className="hidden sm:block mt-2 text-2xs text-muted-foreground">
                      Card dues are everything charged to the cards you marked this calendar month, in IST, less
                      refunds, including charges you don't count as spending, like a gift card load.
                    </p>
                  </>
                ) : (
                  !dues.isLoading && (
                    <p className="py-3 text-xs text-muted-foreground">
                      No cards marked. Mark your credit cards on the{' '}
                      <Link to="/bank-accounts" className="text-primary/80 hover:text-primary">
                        Bank Accounts
                      </Link>{' '}
                      page and their spend this month is taken off net worth.
                    </p>
                  )
                )}
              </section>
            </div>
          )}
        </>
      )}
    </>
  );
}
