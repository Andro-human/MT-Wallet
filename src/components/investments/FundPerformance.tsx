import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import type { FundHolding, FundPerformance as Perf } from '@/hooks/useInvestments';
import { compareFund, type FundComparison, type FundPeriod as Period, type Verdict } from '@/lib/fundVerdict';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { day, plural } from './format';

const PERIODS: Period[] = ['1Y', '3Y', '5Y'];
const TABS: { key: Verdict; label: string }[] = [
  { key: 'out', label: 'Out perform' },
  { key: 'inline', label: 'In line' },
  { key: 'under', label: 'Under perform' },
];

const pct = (n: number) => `${(n * 100).toFixed(2)}%`;
const pp = (n: number) => `${Math.abs(n * 100).toFixed(2)} percentage points`;

/** How the comparison reads under a fund: the gap to the category median, and its rank. */
export function ComparisonLine({ c }: { c: FundComparison }) {
  if (c.cagr === null || !c.group || c.group.median === null) return null;
  const gap = c.cagr - c.group.median;
  const level = Math.abs(gap) < 0.00005;
  return (
    <span>
      {level ? (
        <>
          <span className="text-foreground">matches</span> the {c.group.label} median ({pct(c.group.median)})
        </>
      ) : (
        <>
          <span className={gap > 0 ? 'text-gold' : 'text-foreground'}>{gap > 0 ? 'beat' : 'trails'}</span> the {c.group.label}{' '}
          median ({pct(c.group.median)}) by {pp(gap)}
        </>
      )}
      {c.percentile !== null && <> · better than {Math.round(c.percentile * 100)}% of {c.group.peer_count} funds</>}
      {c.viaDirect && <> · ranked by its Direct plan; yours returned {c.ownCagr !== null ? pct(c.ownCagr) : '—'}</>}
    </span>
  );
}

export function FundPerformanceSection({
  funds,
  perf,
  loading,
  slug,
}: {
  funds: FundHolding[];
  perf: Map<string, Perf> | undefined;
  loading: boolean;
  slug: string;
}) {
  const [period, setPeriod] = useState<Period>('3Y');
  const [tab, setTab] = useState<Verdict>('out');
  const held = funds.filter((h) => h.held);
  const rows = held.map((h) => ({ h, c: compareFund(h.asset.amfi_code ? perf?.get(h.asset.amfi_code) : undefined, period) }));
  const compared = rows.filter((r) => r.c.verdict !== null);
  const uncompared = rows.filter((r) => r.c.verdict === null);
  const comparedValue = compared.reduce((s, r) => s + (r.h.value ?? 0), 0);
  const underValue = compared.filter((r) => r.c.verdict === 'under').reduce((s, r) => s + (r.h.value ?? 0), 0);
  const shown = compared
    .filter((r) => r.c.verdict === tab)
    .sort((a, b) => (b.c.cagr ?? 0) - (b.c.group?.median ?? 0) - ((a.c.cagr ?? 0) - (a.c.group?.median ?? 0)));
  const asOf = rows.map((r) => r.c.group?.as_of).filter(Boolean).sort().pop();
  const chip = 'px-2 py-0.5 rounded text-2xs font-mono uppercase tracking-wider transition-colors';

  return (
    <section className="mb-10">
      <div className="flex items-baseline justify-between gap-3 border-b border-border/60 pb-1.5 mb-3">
        <h2 className="text-2xs font-mono uppercase tracking-widest text-muted-foreground">Fund performance</h2>
        <div className="flex items-center gap-1" role="group" aria-label="Fund performance period">
          {PERIODS.map((p) => (
            <button
              key={p}
              onClick={() => setPeriod(p)}
              aria-pressed={period === p}
              className={cn(chip, period === p ? 'bg-muted/40 text-foreground' : 'text-muted-foreground hover:text-foreground')}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-24 rounded bg-muted/20" />
      ) : compared.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No fund has enough category peers with a {period} record to compare against yet.
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground mb-3">
            <span className="amount text-foreground">{comparedValue > 0 ? Math.round((underValue / comparedValue) * 100) : 0}%</span> of your
            compared funds by value is under-performing its category over {period === '1Y' ? '1 year' : `${period[0]} years`}.
          </p>
          <div className="flex items-baseline gap-4 mb-1" role="tablist">
            {TABS.map((t) => {
              const n = compared.filter((r) => r.c.verdict === t.key).length;
              return (
                <button
                  key={t.key}
                  role="tab"
                  aria-selected={tab === t.key}
                  onClick={() => setTab(t.key)}
                  className={cn(
                    'text-2xs font-mono uppercase tracking-widest pb-0.5 border-b transition-colors',
                    tab === t.key ? 'text-foreground border-foreground' : 'text-muted-foreground border-transparent hover:text-foreground',
                  )}
                >
                  {t.label} · {n}
                </button>
              );
            })}
          </div>
          {shown.length === 0 ? (
            <p className="py-3 text-xs text-muted-foreground">None of your funds here over {period}.</p>
          ) : (
            shown.map(({ h, c }) => (
              <Link
                key={h.assetId}
                to={`/net-worth/${slug}/${h.assetId}`}
                className="group block border-b border-border/40 last:border-b-0 py-3"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm truncate group-hover:text-primary transition-colors">{h.asset.name}</span>
                  <span className="flex items-baseline gap-2 shrink-0">
                    <span className="amount text-sm">{c.cagr !== null ? pct(c.cagr) : '—'}</span>
                    <span className="text-2xs font-mono text-muted-foreground">{period} CAGR</span>
                    <ChevronRight className="w-3.5 h-3.5 self-center text-muted-foreground" />
                  </span>
                </div>
                <p className="mt-0.5 text-2xs text-muted-foreground">
                  <ComparisonLine c={c} />
                </p>
              </Link>
            ))
          )}
        </>
      )}

      {!loading && (
        <p className="mt-3 text-2xs text-muted-foreground">
          Each fund's CAGR against the direct growth plans in its category, among funds open today
          {asOf ? `, as of ${day(asOf)}` : ''}. Top quarter out-performs and bottom quarter under-performs; index funds
          are in line within half a percentage point of their peers.
          {uncompared.length > 0 && (
            <>
              {' '}
              {plural(uncompared.length, 'fund')} without a fair comparison over {period}:{' '}
              {uncompared.map((r) => r.h.asset.name).join(', ')}.
            </>
          )}
        </p>
      )}
    </section>
  );
}

const VERDICT_TEXT: Record<Verdict, string> = { out: 'out-performs', inline: 'in line', under: 'under-performs' };

/** One fund's CAGR beside its category's, for each period it is old enough for. */
export function FundStanding({ perf, loading }: { perf: Perf | undefined; loading: boolean }) {
  if (loading) return <Skeleton className="h-20 mb-8 rounded bg-muted/20" />;
  if (!perf) return null;
  const rows = PERIODS.map((p) => ({ p, c: compareFund(perf, p) })).filter((r) => r.c.cagr !== null || r.c.ownCagr !== null);
  if (rows.length === 0) return null;
  const label = rows.find((r) => r.c.group)?.c.group?.label;
  return (
    <section className="mb-8">
      <h2 className="text-2xs font-mono uppercase tracking-widest text-muted-foreground border-b border-border/60 pb-1.5 mb-1">
        Fund returns{label ? ` against ${label} funds` : ''}
      </h2>
      <div className="grid grid-cols-[2.5rem_1fr_1fr] sm:grid-cols-[3rem_7rem_7rem_1fr] gap-x-3 py-1.5 text-2xs font-mono uppercase tracking-wider text-muted-foreground">
        <span />
        <span className="text-right">CAGR</span>
        <span className="text-right">median</span>
        <span className="hidden sm:block">standing</span>
      </div>
      {rows.map(({ p, c }) => (
        <div
          key={p}
          className="grid grid-cols-[2.5rem_1fr_1fr] sm:grid-cols-[3rem_7rem_7rem_1fr] gap-x-3 py-1.5 border-t border-border/30 text-xs items-baseline"
        >
          <span className="font-mono text-muted-foreground">{p}</span>
          <span className="amount text-right">{c.cagr !== null ? pct(c.cagr) : c.ownCagr !== null ? pct(c.ownCagr) : '—'}</span>
          <span className="amount text-right text-muted-foreground">{c.group?.median != null ? pct(c.group.median) : '—'}</span>
          <span className="col-span-3 sm:col-span-1 text-2xs text-muted-foreground">
            {c.verdict ? (
              <>
                <span className={c.verdict === 'out' ? 'text-gold' : 'text-foreground'}>{VERDICT_TEXT[c.verdict]}</span>
                {c.percentile !== null && c.group && <> · better than {Math.round(c.percentile * 100)}% of {c.group.peer_count}</>}
                {c.viaDirect && <> · Direct plan; yours {c.ownCagr !== null ? pct(c.ownCagr) : '—'}</>}
              </>
            ) : (
              'too few peers with this record'
            )}
          </span>
        </div>
      ))}
      <p className="mt-2 text-2xs text-muted-foreground">
        CAGR is the fund's own return over the period; your XIRR above depends on when you bought. Medians are among funds
        open today.
      </p>
    </section>
  );
}
