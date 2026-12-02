import { useState } from 'react';
import type { BenchmarkComparison } from '@/hooks/useBenchmarkComparison';
import { BENCHMARK_LABEL } from '@/lib/benchmarkMath';
import { BENCHMARK_CHOICES, type BenchmarkChoice } from '@/lib/chartPeriod';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { day, gainTone, plural, rupee, xirrPercent } from './format';

/** Portfolio against benchmark at the last point shown, each side's XIRR over the same span, and one
 *  line saying what it is measured against (the full list on demand). Warnings show only when they apply. */
export function BenchmarkSummary({ comparison }: { comparison: BenchmarkComparison }) {
  const [open, setOpen] = useState(false);
  const last = comparison.points[comparison.points.length - 1];
  if (!last) return null;
  const gap = last.invested !== null ? last.value - last.invested : null;
  const indices = comparison.parts.filter((p) => p.key !== null);
  const actual = comparison.parts.find((p) => p.key === null);
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
        <span className="amount">
          portfolio <span className="text-foreground">{rupee(last.value)}</span>
          {comparison.portfolioXirr !== null && <> · XIRR {xirrPercent(comparison.portfolioXirr)}</>}
        </span>
        <span className="amount">
          {comparison.label} <span className="text-foreground">{last.invested !== null ? rupee(last.invested) : '—'}</span>
          {comparison.benchmarkXirr !== null && <> · XIRR {xirrPercent(comparison.benchmarkXirr)}</>}
        </span>
        {gap !== null && (
          <span className="amount">
            {gap >= 0 ? 'ahead by' : 'behind by'} <span className={gainTone(gap)}>{rupee(Math.abs(gap))}</span>
          </span>
        )}
      </div>
      <p>
        {indices.length === 1 ? `all in ${indices[0].label}` : `against ${indices.length} indices`}
        {actual && <> · {plural(actual.count, 'holding')} at actual value</>}{' '}
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="underline decoration-dotted underline-offset-2 hover:text-foreground transition-colors"
        >
          {open ? 'hide' : 'which'}
        </button>
      </p>
      {open && (
        <ul className="flex flex-wrap gap-x-4 gap-y-0.5" aria-label="What each part is measured against">
          {comparison.parts.map((p) => (
            <li key={p.key ?? 'actual'}>
              <span className={p.key ? 'text-foreground' : undefined}>{p.label}</span> · {p.holdings}
            </li>
          ))}
        </ul>
      )}
      {comparison.startsLate && (
        <p>
          From {day(comparison.startsLate.date)}, when {comparison.startsLate.label}'s history starts.
        </p>
      )}
      {comparison.stale.map((s) => (
        <p key={s.label}>
          {s.label} prices are {s.days} days old.
        </p>
      ))}
      {comparison.unavailableFrom && (
        <p>
          Stops at {day(comparison.unavailableFrom)}: money taken out was more than the index side held, or an index had no price.
        </p>
      )}
    </div>
  );
}

const CHOICE_LABEL: Record<BenchmarkChoice, string> = {
  category: 'Category indices',
  nifty50: BENCHMARK_LABEL.nifty50,
  nifty500: BENCHMARK_LABEL.nifty500,
  sp500: BENCHMARK_LABEL.sp500,
  nasdaq100: BENCHMARK_LABEL.nasdaq100,
};

export function BenchmarkPicker({ value, onChange }: { value: BenchmarkChoice; onChange: (v: BenchmarkChoice) => void }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as BenchmarkChoice)}>
      <SelectTrigger className="h-7 w-auto gap-2 px-2 text-2xs font-mono uppercase tracking-wider" aria-label="Benchmark">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {BENCHMARK_CHOICES.map((c) => (
          <SelectItem key={c} value={c} className="text-xs">
            {CHOICE_LABEL[c]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
