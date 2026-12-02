import { useEffect, useId, useState } from 'react';
import { format } from 'date-fns';
import { Area, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { periodChange, type ChartPoint } from '@/lib/investmentHistory';
import { CHART_PERIODS, axisTicks, type ChartPeriod, type ChartView } from '@/lib/chartPeriod';
import { formatINRCompact } from '@/lib/formatCurrency';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { gainTone, percent, rupee, signedRupee } from './format';

const tick = {
  fill: 'hsl(var(--muted-foreground))',
  fontSize: 10,
  fontFamily: 'IBM Plex Mono, monospace',
};
const asDate = (d: string) => new Date(`${d}T12:00:00`);
const compact = (n: number) => formatINRCompact(n, 1);
const signedCompact = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${compact(Math.abs(n))}`;
const PERIOD_LABEL: Record<ChartPeriod, string> = {
  '3M': '3M',
  '6M': '6M',
  '1Y': '1Y',
  '3Y': '3Y',
  ALL: 'All',
};
export interface ChartLabels {
  value: string;
  compare: string;
  gap: string;
}

function useWide() {
  const query = '(min-width: 640px)';
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}

type Row = ChartPoint & {
  gain: [number, number] | null;
  loss: [number, number] | null;
  returns: number | null;
  up: [number, number] | null;
  down: [number, number] | null;
};

function ChartTooltip({
  active,
  payload,
  lastDate,
  worth,
  labels,
}: {
  active?: boolean;
  payload?: { payload: Row }[];
  lastDate: string;
  worth: boolean;
  labels: ChartLabels;
}) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const b = p.breakdown;
  const returns = p.invested !== null ? p.value - p.invested : null;
  const row = 'flex justify-between gap-4';
  return (
    <div className="bg-background border border-border px-3 py-2 text-xs min-w-[11rem]">
      <p className="font-mono text-2xs uppercase tracking-wider text-muted-foreground mb-1">
        {p.date === lastDate ? 'Today' : format(asDate(p.date), 'd MMM yyyy')}
        {p.estimated ? ' · estimated' : ''}
      </p>
      <p className={row}>
        <span>{labels.value}</span>
        <span className="amount">{rupee(p.value)}</span>
      </p>
      {worth && b ? (
        <>
          <p className={cn(row, 'text-muted-foreground')}>
            <span>investments</span>
            <span className="amount">{rupee(b.investments)}</span>
          </p>
          <p className={cn(row, 'text-muted-foreground')}>
            <span>bank</span>
            <span className="amount">{rupee(b.bank)}</span>
          </p>
          <p className={cn(row, 'text-muted-foreground')}>
            <span>card dues</span>
            <span className="amount">−{rupee(b.dues)}</span>
          </p>
        </>
      ) : (
        p.invested !== null && (
          <p className={cn(row, 'text-muted-foreground')}>
            <span>{labels.compare}</span>
            <span className="amount">{rupee(p.invested)}</span>
          </p>
        )
      )}
      {returns !== null && (
        <p className={cn(row, 'mt-0.5 pt-0.5 border-t border-border/60')}>
          <span>{labels.gap}</span>
          <span className={cn('amount', gainTone(returns))}>{signedRupee(returns)}</span>
        </p>
      )}
    </div>
  );
}

/** Edge labels anchor inward, so neither the first nor the last can spill past the chart. */
function DateTick({
  x,
  y,
  payload,
  index,
  visibleTicksCount,
}: {
  x?: number;
  y?: number;
  payload?: { value: string };
  index?: number;
  visibleTicksCount?: number;
}) {
  if (!payload) return null;
  const anchor = index === 0 ? 'start' : index === (visibleTicksCount ?? 0) - 1 ? 'end' : 'middle';
  return (
    <text x={x} y={y} dy={12} textAnchor={anchor} fill={tick.fill} fontSize={tick.fontSize} fontFamily={tick.fontFamily}>
      {format(asDate(payload.value), 'MMM yy')}
    </text>
  );
}

/** The value at each labelled month, written above its point; today's is larger and anchored inward. */
function ValueDot({
  cx,
  cy,
  index,
  last,
  labelled,
  text,
  tone = 'hsl(var(--foreground))',
}: {
  cx?: number;
  cy?: number;
  index?: number;
  last: number;
  labelled: boolean;
  text: string;
  tone?: string;
}) {
  if (cx === undefined || cy === undefined || (!labelled && index !== last)) return <g />;
  const isLast = index === last;
  return (
    <g>
      <circle cx={cx} cy={cy} r={isLast ? 3.5 : 2} fill={isLast ? tone : 'hsl(var(--muted-foreground))'} />
      <text
        x={isLast ? cx - 6 : cx}
        y={cy - 8}
        textAnchor={isLast ? 'end' : index === 0 ? 'start' : 'middle'}
        fill={isLast ? tone : 'hsl(var(--muted-foreground))'}
        fontSize={isLast ? 11 : 10}
        fontFamily={tick.fontFamily}
      >
        {text}
      </text>
    </g>
  );
}

function LegendLine({ dashed, dotted, label }: { dashed?: boolean; dotted?: boolean; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <svg width="14" height="2" aria-hidden>
        <line
          x1="0"
          y1="1"
          x2="14"
          y2="1"
          stroke={dashed || dotted ? 'hsl(var(--muted-foreground))' : 'hsl(var(--foreground))'}
          strokeWidth="2"
          strokeLinecap={dotted ? 'round' : undefined}
          strokeDasharray={dotted ? '0.5 3.5' : dashed ? '4 3' : undefined}
        />
      </svg>
      {label}
    </span>
  );
}

const chip = 'px-2 py-0.5 rounded text-2xs font-mono uppercase tracking-wider transition-colors';

export interface ChartControlsProps {
  period: ChartPeriod;
  onPeriod: (p: ChartPeriod) => void;
  view?: ChartView;
  /** Tabs to switch between; none hides them. */
  views?: { key: ChartView; label: string }[];
  onView?: (v: ChartView) => void;
  isDefault: boolean;
  onMakeDefault: () => void;
  saving: boolean;
  saveFailed?: boolean;
  /** Shown beside the period chips. */
  picker?: React.ReactNode;
}

/** Value over time, as month-ends then today, against invested (or, for net worth, net worth at cost).
 *  The band between the two lines is the returns: gold while ahead, grey while behind. */
export function GrowthChart({
  points,
  loading,
  controls,
  note,
  benchmarkLabel = 'benchmark',
  summary,
  error,
}: {
  points: ChartPoint[];
  loading: boolean;
  controls: ChartControlsProps;
  note?: React.ReactNode;
  benchmarkLabel?: string;
  /** Replaces the period summary line. */
  summary?: React.ReactNode;
  /** Shown in place of the chart. */
  error?: string | null;
}) {
  const wide = useWide();
  const syncId = useId();
  const worth = controls.view === 'net_worth';
  const bench = controls.view === 'benchmark';
  const labels: ChartLabels = bench
    ? { value: 'portfolio', compare: benchmarkLabel, gap: 'vs benchmark' }
    : worth
      ? { value: 'net worth', compare: 'at cost', gap: 'returns' }
      : { value: 'current value', compare: 'invested', gap: 'returns' };
  const hasInvested = points.some((p) => p.invested !== null);
  const lastDate = points[points.length - 1]?.date ?? '';
  const values = points.flatMap((p) => (p.invested !== null ? [p.value, p.invested] : [p.value]));
  const lo = values.length ? Math.min(...values) : 0;
  const hi = values.length ? Math.max(...values) : 0;
  const pad = Math.max((hi - lo) * 0.1, Math.abs(hi) * 0.01, 1);
  const rows: Row[] = points.map((p) => {
    const returns = p.invested !== null ? p.value - p.invested : null;
    return {
      ...p,
      gain: p.invested !== null ? [p.invested, Math.max(p.value, p.invested)] : null,
      loss: p.invested !== null ? [Math.min(p.value, p.invested), p.invested] : null,
      returns,
      up: returns !== null ? [0, Math.max(returns, 0)] : null,
      down: returns !== null ? [Math.min(returns, 0), 0] : null,
    };
  });
  const ticks = axisTicks(points.map((p) => p.date), wide ? 8 : 4);
  const labelled = new Set(ticks);
  const last = rows.length - 1;
  const returnValues = rows.flatMap((r) => (r.returns !== null ? [r.returns] : []));
  const rLo = Math.min(0, ...returnValues);
  const rHi = Math.max(0, ...returnValues);
  const rPad = Math.max((rHi - rLo) * 0.15, 1);
  const lastReturns = rows[last]?.returns ?? null;
  const change = periodChange(points);
  const fromLabel = change ? (change.from === lastDate ? 'Today' : format(asDate(change.from), 'MMM yyyy')) : '';

  return (
    <section
      className="mb-8"
      aria-label={
        bench
          ? 'Portfolio against benchmark over time'
          : worth
            ? 'Net worth over time'
            : 'Current value against invested value over time'
      }
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 mb-2">
        {controls.views && controls.views.length > 1 && controls.onView ? (
          <div className="flex items-baseline gap-3" role="tablist">
            {controls.views.map((v) => (
              <button
                key={v.key}
                role="tab"
                aria-selected={controls.view === v.key}
                onClick={() => controls.onView!(v.key)}
                className={cn(
                  'text-2xs font-mono uppercase tracking-widest pb-0.5 border-b transition-colors',
                  controls.view === v.key
                    ? 'text-foreground border-foreground'
                    : 'text-muted-foreground border-transparent hover:text-foreground',
                )}
              >
                {v.label}
              </button>
            ))}
          </div>
        ) : (
          <h2 className="text-2xs font-mono uppercase tracking-widest text-muted-foreground">Growth</h2>
        )}
        <span className="flex items-center gap-3 text-2xs font-mono text-muted-foreground">
          <LegendLine label={labels.value} />
          {hasInvested && <LegendLine dashed={!bench} dotted={bench} label={labels.compare} />}
        </span>
      </div>

      {!loading && summary ? (
        <div className="mb-2 text-2xs text-muted-foreground">{summary}</div>
      ) : (
        !loading &&
        change &&
        !bench && (
          <p className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-2xs text-muted-foreground">
            <span className="font-mono uppercase tracking-wider">{fromLabel} → today</span>
            <span className="amount">
              {worth ? 'net worth' : 'current value'}{' '}
            <span className="text-foreground">{signedCompact(change.value)}</span>
              {change.valuePct !== null ? ` (${percent(change.valuePct)})` : ''}
            </span>
            {!worth && change.invested !== null && (
              <span className="amount">
                invested <span className="text-foreground">{signedCompact(change.invested)}</span>
              </span>
            )}
            {change.returns !== null && (
              <span className="amount">
                returns <span className={gainTone(change.returns)}>{signedCompact(change.returns)}</span>
              </span>
            )}
          </p>
        )
      )}

      {error ? (
        <p className="h-[160px] flex items-center justify-center text-xs text-muted-foreground">{error}</p>
      ) : loading ? (
        <Skeleton className="h-[160px] rounded bg-muted/20" />
      ) : points.length < 2 ? (
        <p className="h-[160px] flex items-center justify-center text-xs text-muted-foreground">Not enough history yet</p>
      ) : (
        <div className="h-[160px]">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={rows} syncId={syncId} margin={{ top: 22, right: 6, bottom: 0, left: 0 }}>
              <XAxis
                dataKey="date"
                ticks={ticks}
                interval={0}
                axisLine={{ stroke: 'hsl(var(--border))' }}
                tickLine={false}
                tick={<DateTick />}
                height={24}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={tick}
                width={44}
                domain={[Math.max(0, lo - pad), hi + pad]}
                tickCount={4}
                tickFormatter={(v: number) => compact(v).replace('₹', '')}
              />
              <Tooltip
                content={<ChartTooltip lastDate={lastDate} worth={worth} labels={labels} />}
                cursor={{ stroke: 'hsl(var(--border))', strokeWidth: 1 }}
              />
              {hasInvested && (
                <>
                  <Area
                    type="monotone"
                    dataKey="gain"
                    stroke="none"
                    fill="hsl(var(--gold))"
                    fillOpacity={0.16}
                    isAnimationActive={false}
                    activeDot={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="loss"
                    stroke="none"
                    fill="hsl(var(--muted-foreground))"
                    fillOpacity={0.14}
                    isAnimationActive={false}
                    activeDot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="invested"
                    stroke="hsl(var(--muted-foreground))"
                    strokeWidth={bench ? 2 : 1.5}
                    strokeLinecap={bench ? 'round' : undefined}
                    strokeDasharray={bench ? '0.5 4' : '4 3'}
                    dot={false}
                    activeDot={{
                      r: 3,
                      fill: 'hsl(var(--background))',
                      stroke: 'hsl(var(--muted-foreground))',
                      strokeWidth: 1.5,
                    }}
                    isAnimationActive={false}
                  />
                </>
              )}
              <Line
                type="monotone"
                dataKey="value"
                stroke="hsl(var(--foreground))"
                strokeWidth={1.75}
                dot={(props: { cx?: number; cy?: number; index?: number; key?: string }) => {
                  const row = props.index !== undefined ? rows[props.index] : undefined;
                  return (
                    <ValueDot
                      key={props.key ?? `dot-${props.index}`}
                      cx={props.cx}
                      cy={props.cy}
                      index={props.index}
                      last={last}
                      labelled={!!row && labelled.has(row.date)}
                      text={row ? (props.index === last ? compact(row.value) : compact(row.value).replace('₹', '')) : ''}
                    />
                  );
                }}
                activeDot={{
                  r: 3.5,
                  fill: 'hsl(var(--background))',
                  stroke: 'hsl(var(--foreground))',
                  strokeWidth: 1.75,
                }}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}

      {!loading && points.length >= 2 && lastReturns !== null && (
        <div className="mt-1">
          <p className="text-2xs font-mono uppercase tracking-widest text-muted-foreground">
            {bench ? 'Ahead of benchmark' : 'Returns'}
          </p>
          <div className="h-[56px]" aria-label="Returns over time">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={rows} syncId={syncId} margin={{ top: 14, right: 6, bottom: 2, left: 44 }}>
                <XAxis dataKey="date" hide />
                <YAxis hide domain={[rLo - rPad, rHi + rPad]} />
                <Tooltip content={() => null} cursor={{ stroke: 'hsl(var(--border))', strokeWidth: 1 }} />
                <ReferenceLine y={0} stroke="hsl(var(--border))" />
                <Area type="monotone" dataKey="up" stroke="none" fill="hsl(var(--gold))" fillOpacity={0.35} isAnimationActive={false} activeDot={false} />
                <Area
                  type="monotone"
                  dataKey="down"
                  stroke="none"
                  fill="hsl(var(--muted-foreground))"
                  fillOpacity={0.3}
                  isAnimationActive={false}
                  activeDot={false}
                />
                <Line
                  type="monotone"
                  dataKey="returns"
                  stroke="hsl(var(--muted-foreground))"
                  strokeWidth={1}
                  isAnimationActive={false}
                  activeDot={{
                    r: 2.5,
                    fill: 'hsl(var(--background))',
                    stroke: 'hsl(var(--foreground))',
                    strokeWidth: 1.5,
                  }}
                  dot={(props: { cx?: number; cy?: number; index?: number; key?: string }) => (
                    <ValueDot
                      key={props.key ?? `rdot-${props.index}`}
                      cx={props.cx}
                      cy={props.cy}
                      index={props.index}
                      last={last}
                      labelled={false}
                      text={signedCompact(lastReturns)}
                      tone={lastReturns > 0 ? 'hsl(var(--gold))' : 'hsl(var(--foreground))'}
                    />
                  )}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex items-center gap-1" role="group" aria-label="Period">
            {CHART_PERIODS.map((p) => (
              <button
                key={p}
                onClick={() => controls.onPeriod(p)}
                aria-pressed={controls.period === p}
                className={cn(
                  chip,
                  controls.period === p ? 'bg-muted/40 text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {PERIOD_LABEL[p]}
              </button>
            ))}
          </div>
          {controls.picker}
        </div>
        {controls.isDefault ? (
          <span className="text-2xs font-mono text-muted-foreground">default</span>
        ) : (
          <button
            onClick={controls.onMakeDefault}
            disabled={controls.saving}
            className="text-2xs font-mono uppercase tracking-wider text-primary hover:underline underline-offset-4 transition-colors disabled:opacity-60"
          >
            {controls.saving ? 'Saving…' : controls.saveFailed ? 'Not saved · retry' : 'Make default'}
          </button>
        )}
      </div>
      {(note || points.some((p) => p.estimated)) && (
        <p className="mt-2 text-2xs text-muted-foreground">
          {points.some((p) => p.estimated) && 'Months before a holding’s first stored price are drawn at its invested value. '}
          {note}
        </p>
      )}
    </section>
  );
}
