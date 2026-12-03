import { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ChevronRight } from 'lucide-react';
import type { AssetTransactionRow, FundHolding } from '@/hooks/useInvestments';
import type { DayChange } from '@/lib/investmentMath';
import { formatINR } from '@/lib/formatCurrency';
import { PALETTE } from '@/lib/categoryColors';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { AwaitingCasNote } from './CdslNotice';
import {
  day,
  dollars,
  gainTone,
  marketPrice,
  navPrice,
  percent,
  rupee,
  signedDollars,
  signedRupee,
  since,
  typeLabel,
  unitPlaces,
  units,
  xirrPercent,
} from './format';

const LEDGER_PAGE = 25;

export function Stat({
  label,
  loading = false,
  children,
  note,
}: {
  label: string;
  loading?: boolean;
  children: React.ReactNode;
  note?: React.ReactNode;
}) {
  return (
    <div>
      <p className="text-2xs font-mono uppercase tracking-widest text-muted-foreground mb-1">{label}</p>
      {loading ? <Skeleton className="h-7 w-24 bg-muted/20" /> : children}
      {!loading && note ? <p className="text-2xs font-mono text-muted-foreground mt-0.5">{note}</p> : null}
    </div>
  );
}

export const statFigure = 'text-xl sm:text-2xl font-semibold currency-display';

/** "+₹1,234 (+0.4%)", gold when up. */
export function DayAmount({ change, className }: { change: DayChange; className?: string }) {
  return (
    <span className={cn(gainTone(change.amount), className)}>
      {signedRupee(change.amount)}
      {change.base > 0 ? ` (${percent(change.amount / change.base)})` : ''}
    </span>
  );
}

/** Current value, invested value, total returns and XIRR, in the stat strip. */
export function ReturnsStrip({
  value,
  invested,
  returns,
  xirr,
  day = null,
  xirrDays = null,
  loading = false,
}: {
  value: number | null;
  invested: number | null;
  returns: number | null;
  xirr: number | null;
  day?: DayChange | null;
  /** Days the XIRR spans; under a year earns a caution. */
  xirrDays?: number | null;
  loading?: boolean;
}) {
  const returnsPct = returns !== null && invested ? returns / invested : null;
  return (
    <div className="stat-strip items-stretch mb-3 pb-5 border-b border-border/60">
      <Stat
        label="Current value"
        loading={loading}
        note={
          day ? (
            <>
              1D <DayAmount change={day} /> {since(day.since)}
            </>
          ) : undefined
        }
      >
        <p className={cn(statFigure, 'text-foreground')}>{value !== null ? rupee(value) : '—'}</p>
      </Stat>
      <Stat label="Invested value" loading={loading}>
        <p className={cn(statFigure, 'text-foreground')}>{invested !== null ? rupee(invested) : '—'}</p>
      </Stat>
      <Stat label="Total returns" loading={loading} note={returnsPct !== null ? percent(returnsPct) : undefined}>
        <p className={cn(statFigure, gainTone(returns))}>{returns !== null ? signedRupee(returns) : '—'}</p>
      </Stat>
      <Stat
        label="XIRR"
        loading={loading}
        note={
          xirr === null
            ? undefined
            : xirrDays !== null && xirrDays < 365
              ? 'under 1 year: annualised, so it can overstate'
              : 'a year, money-weighted'
        }
      >
        <p className={cn(statFigure, 'text-foreground')}>{xirr !== null ? xirrPercent(xirr) : '—'}</p>
      </Stat>
    </div>
  );
}

/** One instrument's transactions, newest first, a page at a time. */
export function Ledger({ rows, places }: { rows: AssetTransactionRow[]; places: number }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / LEDGER_PAGE));
  const current = Math.min(page, pages - 1);
  const shown = rows.slice(current * LEDGER_PAGE, (current + 1) * LEDGER_PAGE);
  const pager = 'text-[10px] font-mono uppercase tracking-wider transition-colors disabled:text-muted-foreground disabled:cursor-default';

  if (rows.length === 0) {
    return <p className="mt-3 text-xs text-muted-foreground">No transactions recorded.</p>;
  }
  return (
    <div>
      <div className="hidden sm:grid grid-cols-[6.5rem_1fr_7rem_6rem_7.5rem] gap-3 py-1.5 border-b border-border/60 text-2xs font-mono uppercase tracking-wider text-muted-foreground">
        <span>Date</span>
        <span>Type</span>
        <span className="text-right">Units</span>
        <span className="text-right">Price</span>
        <span className="text-right">Amount</span>
      </div>
      {shown.map((t) => (
        <div
          key={t.id}
          className="grid grid-cols-[5.5rem_1fr_auto] sm:grid-cols-[6.5rem_1fr_7rem_6rem_7.5rem] gap-x-3 py-1.5 border-b border-border/30 text-xs items-baseline"
        >
          <span className="amount text-muted-foreground">{day(t.txn_date)}</span>
          <span className="text-muted-foreground truncate">{typeLabel(t)}</span>
          <span className="hidden sm:block amount text-right text-muted-foreground">
            {t.units !== null ? units(t.units, places) : ''}
          </span>
          <span className="hidden sm:block amount text-right text-muted-foreground">
            {t.price !== null ? (t.currency === 'USD' ? `$${navPrice(t.price)}` : navPrice(t.price)) : ''}
          </span>
          <span className="amount text-right">
            {t.amount === null
              ? ''
              : t.currency === 'USD'
                ? `${dollars(t.amount)}${t.amount_inr !== null ? ` · ${formatINR(t.amount_inr, true)}` : ''}`
                : formatINR(t.amount, true)}
          </span>
          {t.units !== null && (
            <span className="sm:hidden col-span-3 amount text-2xs text-muted-foreground">
              {units(t.units, places)} units{t.price !== null ? ` at ${navPrice(t.price)}` : ''}
            </span>
          )}
        </div>
      ))}
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-between">
          <button className={cn(pager, 'text-primary hover:underline underline-offset-4')} disabled={current === 0} onClick={() => setPage(current - 1)}>
            ← Newer
          </button>
          <span className="text-2xs font-mono text-muted-foreground">
            {current * LEDGER_PAGE + 1}–{current * LEDGER_PAGE + shown.length} of {rows.length}
          </span>
          <button className={cn(pager, 'text-primary hover:underline underline-offset-4')} disabled={current === pages - 1} onClick={() => setPage(current + 1)}>
            Older →
          </button>
        </div>
      )}
    </div>
  );
}

/** The metadata line under a holding's name, plus its warnings. */
export function HoldingFacts({ holding: h, showDay = true }: { holding: FundHolding; showDay?: boolean }) {
  const held = h.held;
  const returnsPct = h.unrealisedGain !== null && h.invested ? h.unrealisedGain / h.invested : null;
  const isStock = h.asset.asset_class !== 'mutual_fund';
  const isCrypto = h.asset.asset_class === 'crypto';
  const places = unitPlaces(h.asset.asset_class);
  const native = h.native;
  const avgCost =
    held && native?.invested != null ? native.invested / h.units : held && h.invested !== null ? h.invested / h.units : null;
  const priceText = (n: number) => (native ? `$${navPrice(n)}` : navPrice(n));
  const avgText = (n: number) => (!isStock ? navPrice(n) : native ? `$${marketPrice(n)}` : marketPrice(n));
  const line = 'mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-2xs text-muted-foreground';

  return (
    <>
      {h.kind === 'ledger' ? (
        <div className={line}>
          {h.invested !== null && <span className="amount">contributed {rupee(h.invested)}</span>}
          {h.unrealisedGain !== null && (
            <span className="amount">
              interest <span className={gainTone(h.unrealisedGain)}>{signedRupee(h.unrealisedGain)}</span>
            </span>
          )}
          {h.pension ? <span className="amount">pension {rupee(h.pension)}, not counted</span> : null}
          {h.xirr !== null && <span className="amount">XIRR {xirrPercent(h.xirr)}</span>}
          {h.valueDate && <span className="amount">as of {day(h.valueDate)}</span>}
        </div>
      ) : (
        <div className={line}>
          <span className="amount">
            {h.unitsUnknown
              ? 'units unknown'
              : held
                ? `${units(h.units, places)} ${isCrypto ? 'coins' : isStock ? 'shares' : 'units'}`
                : isStock
                  ? 'all sold'
                  : 'fully redeemed'}
          </span>
          {h.invested !== null && held && <span className="amount">invested {rupee(h.invested)}</span>}
          {avgCost !== null && (
            <span className="amount">
              {isStock ? 'avg price' : 'avg NAV'} {avgText(avgCost)}
            </span>
          )}
          {h.price !== null && held && (
            <span className="amount">
              {isStock ? 'price' : 'NAV'} {isCrypto ? marketPrice(h.price) : priceText(h.price)}
              {h.priceDate ? ` (${day(h.priceDate)})` : ''}
            </span>
          )}
          {h.unrealisedGain !== null && held && (
            <span className="amount">
              returns{' '}
              <span className={gainTone(h.unrealisedGain)}>
                {signedRupee(h.unrealisedGain)}
                {returnsPct !== null ? ` (${percent(returnsPct)})` : ''}
              </span>
            </span>
          )}
          {h.xirr !== null && <span className="amount">XIRR {xirrPercent(h.xirr)}</span>}
          {showDay && held && h.dayChange && (
            <span className="amount">
              1D <DayAmount change={h.dayChange} /> {since(h.dayChange.since)}
            </span>
          )}
          {isStock && h.charges > 0 && <span className="amount">charges {formatINR(h.charges, true)}</span>}
        </div>
      )}

      {native && held && (
        <div className="mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-2xs text-muted-foreground">
          {native.value !== null && <span className="amount">{dollars(native.value)}</span>}
          {native.invested !== null && <span className="amount">invested {dollars(native.invested)}</span>}
          {native.unrealisedGain !== null && (
            <span className="amount">
              returns <span className={gainTone(native.unrealisedGain)}>{signedDollars(native.unrealisedGain)}</span>
            </span>
          )}
          {h.fxRate !== null && (
            <span className="amount">
              valued at ₹{h.fxRate.toFixed(2)}/${h.fxRateDate ? ` (${day(h.fxRateDate)})` : ''}
            </span>
          )}
          <span>cost at each trade day's reference rate</span>
        </div>
      )}

      {h.unitsMismatch && h.observedUnits !== null && h.observedAsOf && (
        <p className="mt-1.5 text-2xs text-warning">
          Units do not match the statement: the ledger adds up to <span className="amount">{units(h.units, places)}</span>,
          the statement of {day(h.observedAsOf)} closed at <span className="amount">{units(h.observedUnits, places)}</span>.
        </p>
      )}
      {h.balanceMismatch && (
        <p className="mt-1.5 text-2xs text-warning">
          The stored rows do not add up to the passbook balance{h.valueDate ? ` of ${day(h.valueDate)}` : ''}. Import the
          latest passbook again to replace them.
        </p>
      )}
      {h.awaitingCas && <AwaitingCasNote awaiting={h.awaitingCas} />}
      {h.incompleteHistory && (
        <p className="mt-1.5 text-2xs text-muted-foreground">
          History is incomplete: units were sold that no imported purchase accounts for.{' '}
          {h.unitsUnknown
            ? h.valuedFromStatement
              ? `Later sales exceed the units on the ${day(h.valuedFromStatement)} statement, so how many are held is unknown and it has no value; import a newer statement.`
              : 'How many are held is unknown, so it has no value; import a statement that covers the earlier purchases.'
            : h.valuedFromStatement
              ? `Valued at the units on the ${day(h.valuedFromStatement)} statement, plus trades since. Value only; left out of invested, returns and XIRR.`
              : 'Value only; left out of invested, returns and XIRR.'}
        </p>
      )}
      {held && h.value === null && !h.unitsUnknown && (
        <p className="mt-1.5 text-2xs text-muted-foreground">No price has been fetched for this yet, so it has no value or returns.</p>
      )}
    </>
  );
}

/** A holding in its class list; opens the instrument page. */
export function HoldingRow({
  holding: h,
  index,
  maxValue,
  to,
}: {
  holding: FundHolding;
  index: number;
  maxValue: number;
  to: string;
}) {
  const barWidth = maxValue > 0 && h.value ? (h.value / maxValue) * 100 : 0;
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index, 12) * 0.02, duration: 0.3 }}
      className="border-b border-border/50 last:border-b-0 py-3.5"
    >
      <Link to={to} className="group block">
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-heading text-lg font-normal truncate group-hover:text-primary transition-colors">
            {h.asset.name}
          </span>
          <span className="flex items-baseline gap-2 shrink-0">
            <span className="amount text-sm">{h.value !== null ? rupee(h.value) : h.unitsUnknown ? 'no value' : 'no price'}</span>
            <ChevronRight className="w-3.5 h-3.5 self-center text-muted-foreground" />
          </span>
        </div>
        <HoldingFacts holding={h} />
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

/** "← Investments" style link to the level above. */
export function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Link to={to} className="inline-block mb-3 text-2xs font-mono uppercase tracking-widest text-muted-foreground hover:text-primary transition-colors">
      ← {label}
    </Link>
  );
}

/** The investments query failed: says so and offers a retry, rather than an empty page. */
export function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="text-center py-16">
      <p className="font-medium">Could not load your investments</p>
      <p className="text-sm text-muted-foreground mt-1 max-w-sm mx-auto">
        Nothing is lost. The holdings could not be read just now.
      </p>
      <button
        onClick={onRetry}
        className="mt-5 inline-flex items-center px-4 py-2 rounded-lg border border-border text-sm font-medium hover:bg-muted/30 transition-colors"
      >
        Try again
      </button>
    </div>
  );
}
