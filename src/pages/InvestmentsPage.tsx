import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { format } from 'date-fns';
import { ChevronDown, FileUp, Plus, RefreshCw, Sprout } from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { BrokerMailStatus } from '@/components/investments/BrokerMailStatus';
import { ImportStatementDialog } from '@/components/investments/ImportStatementDialog';
import { FdCloseDialog, FdDialog } from '@/components/investments/FdDialogs';
import { fdDraftFrom, newFdDraft } from '@/components/investments/fdDraft';
import { BalanceDialog, type BankAsset } from '@/components/investments/BalanceDialog';
import { BalanceRow, FdRow } from '@/components/investments/ManualHoldingRows';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  useInvestments,
  useRefreshPrices,
  type AssetClassKey,
  type AssetTransactionRow,
  type FundHolding,
} from '@/hooks/useInvestments';
import type { FdForm, ManualRequest } from '@/hooks/useManualInvestments';
import { formatINR } from '@/lib/formatCurrency';
import { PALETTE } from '@/lib/categoryColors';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';

const LEDGER_PAGE = 24;

const day = (d: string) => format(new Date(`${d}T12:00:00`), 'd MMM yyyy');
const rupee = (n: number) => formatINR(Math.round(n), false);
const signedRupee = (n: number) => `${n > 0 ? '+' : ''}${rupee(n)}`;
const percent = (rate: number) => `${rate > 0 ? '+' : ''}${(rate * 100).toFixed(1)}%`;
const xirrPercent = (rate: number) => `${rate > 0 ? '+' : ''}${(rate * 100).toFixed(2)}%`;
const units = (n: number, places = 3) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: places, maximumFractionDigits: places });
/** Coins are exact to 8 decimals; funds and shares read at 3. */
const unitPlaces = (assetClass: string) => (assetClass === 'crypto' ? 8 : 3);
const navPrice = (n: number) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
/** Paise for a market price; a coin under ₹1 keeps 4 significant digits so it does not read as 0.00. */
const marketPrice = (n: number) =>
  Math.abs(n) >= 1
    ? n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : n.toLocaleString('en-IN', { maximumSignificantDigits: 4 });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const dollars = (n: number) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signedDollars = (n: number) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${dollars(Math.abs(n))}`;

const TYPE_LABEL: Record<string, string> = {
  buy: 'buy',
  sell: 'sell',
  switch_in: 'switch in',
  switch_out: 'switch out',
  dividend_payout: 'dividend',
  dividend_reinvest: 'dividend reinvested',
  tax: 'tax',
  reversal: 'reversal',
  contribution: 'contribution',
  interest: 'interest',
  fee: 'fee',
  fd_close: 'closed',
  withdrawal: 'withdrawal',
  transfer_in: 'transfer in',
  transfer_out: 'transfer out',
};

const HOLDING_NOUN: Record<AssetClassKey, { held: string; closed: string }> = {
  mutual_fund: { held: 'fund', closed: 'fully redeemed fund' },
  in_stock: { held: 'holding', closed: 'sold holding' },
  us_stock: { held: 'holding', closed: 'sold holding' },
  crypto: { held: 'coin', closed: 'sold coin' },
  fd: { held: 'deposit', closed: 'closed deposit' },
  epf: { held: 'account', closed: 'empty account' },
  bank: { held: 'account', closed: 'account without a balance' },
};

const PRICED: ReadonlySet<AssetClassKey> = new Set(['mutual_fund', 'in_stock', 'us_stock', 'crypto']);

const TAX_LABEL: Record<string, string> = {
  STAMP_DUTY_TAX: 'stamp duty',
  STT_TAX: 'STT',
  TDS_TAX: 'TDS',
};

const SHARE_LABEL: Record<string, string> = {
  employee: 'your share',
  employer: "employer's share",
  pension: 'pension (EPS)',
};

const typeLabel = (t: AssetTransactionRow) => {
  const base = (t.txn_type === 'tax' && t.raw_type && TAX_LABEL[t.raw_type]) || TYPE_LABEL[t.txn_type] || t.txn_type;
  const share = t.source_kind === 'epf_passbook' && t.raw_type ? SHARE_LABEL[t.raw_type] : undefined;
  return share ? `${base} · ${share}` : base;
};

const gainTone = (n: number | null) => (n !== null && n > 0 ? 'text-gold' : 'text-foreground');

function Stat({
  label,
  loading,
  children,
  note,
}: {
  label: string;
  loading: boolean;
  children: React.ReactNode;
  note?: React.ReactNode;
}) {
  return (
    <div>
      <p className="text-2xs font-mono uppercase tracking-widest text-muted-foreground mb-1">
        {label}
      </p>
      {loading ? <Skeleton className="h-7 w-24 bg-muted/20" /> : children}
      {!loading && note ? (
        <p className="text-2xs font-mono text-muted-foreground mt-0.5">{note}</p>
      ) : null}
    </div>
  );
}

function Ledger({ rows, places }: { rows: AssetTransactionRow[]; places: number }) {
  const [limit, setLimit] = useState(LEDGER_PAGE);
  return (
    <div className="mt-2 pl-3 border-l border-border/50">
      <div className="hidden sm:grid grid-cols-[6.5rem_1fr_7rem_6rem_7.5rem] gap-3 py-1 text-2xs font-mono uppercase tracking-wider text-muted-foreground">
        <span>Date</span>
        <span>Type</span>
        <span className="text-right">Units</span>
        <span className="text-right">Price</span>
        <span className="text-right">Amount</span>
      </div>
      {rows.slice(0, limit).map((t) => (
        <div
          key={t.id}
          className="grid grid-cols-[5.5rem_1fr_auto] sm:grid-cols-[6.5rem_1fr_7rem_6rem_7.5rem] gap-x-3 py-1 text-xs items-baseline"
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
      {rows.length > limit && (
        <button
          onClick={() => setLimit((l) => l + LEDGER_PAGE)}
          className="mt-1 text-[10px] font-mono uppercase tracking-wider text-primary/70 hover:text-primary transition-colors"
        >
          Show {Math.min(LEDGER_PAGE, rows.length - limit)} more
          <span className="text-muted-foreground ml-1.5">of {rows.length}</span>
        </button>
      )}
    </div>
  );
}

function FundRow({
  holding,
  index,
  maxValue,
  expanded,
  onToggle,
}: {
  holding: FundHolding;
  index: number;
  maxValue: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const h = holding;
  const held = h.held;
  const barWidth = maxValue > 0 && h.value ? (h.value / maxValue) * 100 : 0;
  const gainPct =
    h.unrealisedGain !== null && h.invested ? h.unrealisedGain / h.invested : null;
  const isStock = h.asset.asset_class !== 'mutual_fund';
  const isCrypto = h.asset.asset_class === 'crypto';
  const places = unitPlaces(h.asset.asset_class);
  const native = h.native;
  const avgCost =
    held && native?.invested != null
      ? native.invested / h.units
      : held && h.invested !== null
        ? h.invested / h.units
        : null;
  const priceText = (n: number) => (native ? `$${navPrice(n)}` : navPrice(n));
  const avgText = (n: number) => (!isStock ? navPrice(n) : native ? `$${marketPrice(n)}` : marketPrice(n));

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index, 12) * 0.02, duration: 0.3 }}
      className="border-b border-border/50 last:border-b-0 py-3.5"
    >
      <button onClick={onToggle} aria-expanded={expanded} className="group w-full text-left">
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-heading text-lg font-normal truncate group-hover:text-primary transition-colors">
            {h.asset.name}
          </span>
          <span className="flex items-baseline gap-2 shrink-0">
            <span className="amount text-sm">
              {h.value !== null ? rupee(h.value) : 'no price'}
            </span>
            <ChevronDown
              className={cn(
                'w-3.5 h-3.5 self-center text-muted-foreground transition-transform',
                expanded && 'rotate-180',
              )}
            />
          </span>
        </div>

        {h.kind === 'ledger' ? (
          <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-2xs text-muted-foreground">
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
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-2xs text-muted-foreground">
          <span className="amount">
            {held
              ? `${units(h.units, places)} ${isCrypto ? 'coins' : isStock ? 'shares' : 'units'}`
              : isStock
                ? 'all sold'
                : 'fully redeemed'}
          </span>
          {h.invested !== null && held && (
            <span className="amount">invested {rupee(h.invested)}</span>
          )}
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
              gain{' '}
              <span className={gainTone(h.unrealisedGain)}>
                {signedRupee(h.unrealisedGain)}
                {gainPct !== null ? ` (${percent(gainPct)})` : ''}
              </span>
            </span>
          )}
          {h.realisedGain ? (
            <span className="amount">
              realised <span className={gainTone(h.realisedGain)}>{signedRupee(h.realisedGain)}</span>
            </span>
          ) : null}
          {h.xirr !== null && <span className="amount">XIRR {xirrPercent(h.xirr)}</span>}
          {isStock && h.charges > 0 && (
            <span className="amount">charges {formatINR(h.charges, true)}</span>
          )}
        </div>
        )}

        {native && held && (
          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-2xs text-muted-foreground">
            {native.value !== null && <span className="amount">{dollars(native.value)}</span>}
            {native.invested !== null && (
              <span className="amount">invested {dollars(native.invested)}</span>
            )}
            {native.unrealisedGain !== null && (
              <span className="amount">
                gain{' '}
                <span className={gainTone(native.unrealisedGain)}>
                  {signedDollars(native.unrealisedGain)}
                </span>
              </span>
            )}
            {h.fxRate !== null && (
              <span className="amount">
                valued at ₹{h.fxRate.toFixed(2)}/$
                {h.fxRateDate ? ` (${day(h.fxRateDate)})` : ''}
              </span>
            )}
            <span>cost at each trade day's reference rate</span>
          </div>
        )}

        <div className="mt-2 h-1.5 w-full rounded-full bg-muted/20 overflow-hidden">
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: `${barWidth}%` }}
            transition={{ delay: 0.2, duration: 0.5 }}
            className="h-full rounded-full"
            style={{ backgroundColor: PALETTE[index % PALETTE.length] }}
          />
        </div>
      </button>

      {h.unitsMismatch && h.observedUnits !== null && h.observedAsOf && (
        <p className="mt-1.5 text-2xs text-warning">
          Units do not match the statement: the ledger adds up to{' '}
          <span className="amount">{units(h.units, places)}</span>, the statement of {day(h.observedAsOf)}{' '}
          closed at <span className="amount">{units(h.observedUnits, places)}</span>.
        </p>
      )}
      {h.balanceMismatch && (
        <p className="mt-1.5 text-2xs text-warning">
          The stored rows do not add up to the passbook balance{h.valueDate ? ` of ${day(h.valueDate)}` : ''}.
          Import the latest passbook again to replace them.
        </p>
      )}
      {h.incompleteHistory && (
        <p className="mt-1.5 text-2xs text-muted-foreground">
          History is incomplete: units were sold that no imported purchase accounts for. Value
          only; left out of invested, gain and XIRR.
        </p>
      )}
      {held && h.value === null && (
        <p className="mt-1.5 text-2xs text-muted-foreground">
          No price has been fetched for this fund yet, so it has no value or gain.
        </p>
      )}

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <Ledger rows={h.ledger} places={places} />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

export default function InvestmentsPage() {
  const { view, isLoading, isError, refetch } = useInvestments();
  const refreshPrices = useRefreshPrices();
  const { toast } = useToast();
  const startPriceRefresh = () =>
    refreshPrices.mutate(undefined, {
      onSuccess: (failed) => {
        if (failed.length > 0) toast({ title: 'Some prices could not be fetched', description: 'The others are up to date. Try again later.' });
      },
      onError: (err) => toast({ title: 'Could not refresh prices', description: err.message, variant: 'destructive' }),
    });
  const [expanded, setExpanded] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [showRedeemed, setShowRedeemed] = useState(false);
  const [fdDialog, setFdDialog] = useState<{ draft: FdForm; mode: 'add' | 'edit' | 'renew'; before?: ManualRequest[] } | null>(null);
  const [closing, setClosing] = useState<{ holding: FundHolding; mode: 'close' | 'renew' } | null>(null);
  const [balanceDialog, setBalanceDialog] = useState<{ kind: 'bank' | 'epf'; target?: { assetId: string; name: string } } | null>(null);
  const today = format(new Date(), 'yyyy-MM-dd');

  const holdings = view?.holdings ?? [];
  const totals = view?.totals;
  const isEmpty = !isLoading && !isError && holdings.length === 0;
  const maxValue = holdings.reduce((m, h) => Math.max(m, h.value ?? 0), 0);
  const bankAssets: BankAsset[] = holdings
    .filter((h) => h.asset.asset_class === 'bank')
    .map((h) => {
      const t = (h.asset.terms ?? {}) as Record<string, unknown>;
      return {
        assetId: h.assetId,
        bank: typeof t.bank === 'string' ? t.bank : null,
        last4: typeof t.last4 === 'string' ? t.last4 : null,
      };
    });

  const addMenu = (primary: boolean) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          className={cn(
            'inline-flex items-center gap-1.5 rounded-lg text-sm transition-colors shrink-0',
            primary
              ? 'px-4 py-2 border border-border font-medium hover:bg-muted/30'
              : 'px-3 py-1.5 border border-border text-muted-foreground hover:text-foreground hover:bg-muted/30',
          )}
        >
          <Plus className="w-4 h-4" /> Add
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={() => setFdDialog({ draft: newFdDraft(), mode: 'add' })}>
          Fixed deposit
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setBalanceDialog({ kind: 'bank' })}>Bank balance</DropdownMenuItem>
        <DropdownMenuItem onClick={() => setBalanceDialog({ kind: 'epf' })}>EPF balance by hand</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const totalGainPct =
    totals && totals.invested > 0 ? totals.unrealisedGain / totals.invested : null;

  return (
    <AppLayout>
      <div className="px-5 pt-safe pb-4 page-shell">
        <motion.div
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="mb-8 border-b border-border/50 pb-4 flex items-end justify-between gap-4"
        >
          <div>
            <h1 className="text-3xl font-heading font-bold text-foreground leading-none">
              Investments
            </h1>
            <p className="text-xs font-mono text-muted-foreground mt-2 uppercase tracking-widest">
              Funds, stocks, deposits and balances
            </p>
          </div>
          {!isEmpty && !isError && (
            <div className="flex items-center gap-2">
              <button
                onClick={startPriceRefresh}
                disabled={refreshPrices.isPending}
                aria-label="Refresh prices"
                title="Refresh prices"
                className="inline-flex items-center justify-center p-2 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-muted/30 transition-colors shrink-0 disabled:opacity-60"
              >
                <RefreshCw className={cn('w-4 h-4', refreshPrices.isPending && 'animate-spin')} />
              </button>
              {addMenu(false)}
              <button
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-sm text-muted-foreground hover:text-foreground hover:bg-muted/30 transition-colors shrink-0"
              >
                <FileUp className="w-4 h-4" /> Import
              </button>
            </div>
          )}
        </motion.div>

        {isError ? (
          <div className="text-center py-16">
            <p className="font-medium">Could not load your investments</p>
            <p className="text-sm text-muted-foreground mt-1 max-w-sm mx-auto">
              Nothing is lost. The holdings could not be read just now.
            </p>
            <button
              onClick={() => refetch()}
              className="mt-5 inline-flex items-center px-4 py-2 rounded-lg border border-border text-sm font-medium hover:bg-muted/30 transition-colors"
            >
              Try again
            </button>
          </div>
        ) : isEmpty ? (
          <div className="text-center py-16">
            <Sprout className="w-10 h-10 mx-auto mb-4 text-muted-foreground/30" />
            <p className="font-medium">No holdings yet</p>
            <p className="text-sm text-muted-foreground mt-1 max-w-sm mx-auto">
              Import a statement and every fund or stock appears here with each trade behind it.
              Fixed deposits and bank balances are added by hand.
            </p>
            <div className="mt-5 flex items-center justify-center gap-2">
              <button
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium"
              >
                <FileUp className="w-4 h-4" /> Import a statement
              </button>
              {addMenu(true)}
            </div>
          </div>
        ) : (
          <>
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              className="stat-strip items-stretch mb-3 pb-5 border-b border-border/60"
            >
              <Stat label="Value" loading={isLoading}>
                <p className="text-xl sm:text-2xl font-semibold text-foreground currency-display">
                  {rupee(totals?.value ?? 0)}
                </p>
              </Stat>
              <Stat label="Invested" loading={isLoading}>
                <p className="text-xl sm:text-2xl font-semibold text-foreground currency-display">
                  {rupee(totals?.invested ?? 0)}
                </p>
              </Stat>
              <Stat
                label="Gain"
                loading={isLoading}
                note={totalGainPct !== null ? percent(totalGainPct) : undefined}
              >
                <p
                  className={cn(
                    'text-xl sm:text-2xl font-semibold currency-display',
                    gainTone(totals?.unrealisedGain ?? null),
                  )}
                >
                  {signedRupee(totals?.unrealisedGain ?? 0)}
                </p>
              </Stat>
              <Stat label="XIRR" loading={isLoading} note="a year, money-weighted">
                <p className="text-xl sm:text-2xl font-semibold text-foreground currency-display">
                  {totals && totals.xirr !== null ? xirrPercent(totals.xirr) : '—'}
                </p>
              </Stat>
            </motion.div>

            {!isLoading && view && totals && (
              <div className="mb-8 space-y-1 text-2xs text-muted-foreground">
                {totals.cash !== 0 && (
                  <p>
                    Net worth <span className="amount text-foreground">{rupee(totals.netWorth)}</span>: the
                    value above plus <span className="amount">{rupee(totals.cash)}</span> in bank
                    balances, which stay out of invested, gain and XIRR.
                  </p>
                )}
                {totals.valueOnlyCount > 0 && (
                  <p>
                    {plural(totals.valueOnlyCount, 'balance')} entered by hand{' '}
                    {totals.valueOnlyCount === 1 ? 'counts' : 'count'} toward value only, since a
                    balance alone has no contribution history.
                  </p>
                )}
                {totals.realisedGain !== 0 && (
                  <p>
                    Realised so far{' '}
                    <span className={cn('amount', gainTone(totals.realisedGain))}>
                      {signedRupee(totals.realisedGain)}
                    </span>
                    , kept apart from the gain above.
                  </p>
                )}
                {totals.excludedCount > 0 && (
                  <p>
                    {plural(totals.excludedCount, 'fund')} left out of invested, gain and XIRR
                    because {totals.excludedCount === 1 ? 'its' : 'their'} purchase history is
                    incomplete. {totals.excludedCount === 1 ? 'It still counts' : 'They still count'}{' '}
                    toward value.
                  </p>
                )}
                {totals.unpricedCount > 0 && (
                  <p>
                    {plural(totals.unpricedCount, 'fund')} without a price yet, so value and gain
                    are understated and XIRR is withheld.
                  </p>
                )}
              </div>
            )}

            {isLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Skeleton key={i} className="h-16 rounded bg-muted/20" />
                ))}
              </div>
            ) : (
              <div className="space-y-10">
                {(view?.classes ?? []).map((c) => {
                  const held = c.holdings.filter((h) => h.held);
                  const closed = c.holdings.filter((h) => !h.held);
                  const stock = c.key !== 'mutual_fund';
                  const noun = HOLDING_NOUN[c.key];
                  return (
                    <section key={c.key}>
                      <div className="flex items-baseline justify-between gap-3 border-b border-border/60 pb-1.5">
                        <h2 className="text-2xs font-mono uppercase tracking-widest text-muted-foreground">
                          {c.label} · {plural(held.length, noun.held)}
                        </h2>
                        <span className="amount text-sm">{rupee(c.value)}</span>
                      </div>
                      {c.key === 'fd' && (
                        <p className="mt-1 text-2xs text-muted-foreground">
                          Interest accrued to today from each deposit's terms, before TDS
                        </p>
                      )}
                      {c.key === 'epf' && (
                        <p className="mt-1 text-2xs text-muted-foreground">
                          Passbook as of{' '}
                          <span className="amount text-foreground">
                            {c.holdingsAsOf ? day(c.holdingsAsOf) : 'unknown'}
                          </span>
                          {' · '}this year's interest is credited after 31 March · pension is shown, not counted
                        </p>
                      )}
                      {c.key === 'bank' && (
                        <p className="mt-1 text-2xs text-muted-foreground">
                          Latest balance you entered · in net worth, not in returns
                        </p>
                      )}
                      {PRICED.has(c.key) && (
                      <p className="mt-1 text-2xs text-muted-foreground">
                        {c.key === 'crypto' ? 'Trades as of' : 'Holdings as of'}{' '}
                        <span className="amount text-foreground">
                          {c.holdingsAsOf ? day(c.holdingsAsOf) : 'unknown'}
                        </span>
                        {' · '}prices as of{' '}
                        <span className="amount text-foreground">
                          {c.pricesAsOf ? day(c.pricesAsOf) : 'not fetched yet'}
                        </span>
                        {c.oldestPriceDate && c.oldestPriceDate !== c.pricesAsOf && (
                          <>
                            {' '}
                            (oldest <span className="amount">{day(c.oldestPriceDate)}</span>)
                          </>
                        )}
                        {stock && ' · gains are before charges'}
                      </p>
                      )}
                      {[...held, ...(showRedeemed ? closed : [])].map((h, i) => {
                        const shell = {
                          holding: h,
                          index: i,
                          maxValue,
                          expanded: expanded === h.assetId,
                          onToggle: () => setExpanded(expanded === h.assetId ? null : h.assetId),
                        };
                        if (h.kind === 'fd') {
                          return (
                            <FdRow
                              key={h.assetId}
                              {...shell}
                              onEdit={() => setFdDialog({ draft: fdDraftFrom(h), mode: 'edit' })}
                              onClose={(mode) => setClosing({ holding: h, mode })}
                            />
                          );
                        }
                        if (h.kind === 'cash' || h.valueOnly) {
                          return (
                            <BalanceRow
                              key={h.assetId}
                              {...shell}
                              today={today}
                              onAddBalance={() =>
                                setBalanceDialog({
                                  kind: h.kind === 'cash' ? 'bank' : 'epf',
                                  target: { assetId: h.assetId, name: h.asset.name },
                                })
                              }
                            />
                          );
                        }
                        return <FundRow key={h.assetId} {...shell} />;
                      })}
                      {closed.length > 0 && (
                        <button
                          onClick={() => setShowRedeemed((v) => !v)}
                          className="mt-3 text-[10px] font-mono uppercase tracking-wider text-primary/70 hover:text-primary transition-colors"
                        >
                          {showRedeemed ? 'Hide' : 'Show'} {plural(closed.length, noun.closed)}
                        </button>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
            <BrokerMailStatus
              usStocks={holdings
                .filter((h) => h.asset.asset_class === 'us_stock')
                .map((h) => ({
                  identityKey: h.asset.identity_key,
                  label: h.asset.ticker && h.asset.ticker !== h.asset.name ? `${h.asset.ticker} · ${h.asset.name}` : h.asset.name,
                }))}
            />
          </>
        )}
      </div>

      <ImportStatementDialog open={importOpen} onOpenChange={setImportOpen} />
      {fdDialog && (
        <FdDialog
          open
          onOpenChange={(open) => !open && setFdDialog(null)}
          draft={fdDialog.draft}
          mode={fdDialog.mode}
          before={fdDialog.before}
        />
      )}
      {closing && (
        <FdCloseDialog
          open
          onOpenChange={(open) => !open && setClosing(null)}
          holding={closing.holding}
          mode={closing.mode}
          onRenew={(draft, before) => setFdDialog({ draft, mode: 'renew', before })}
        />
      )}
      {balanceDialog && (
        <BalanceDialog
          open
          onOpenChange={(open) => !open && setBalanceDialog(null)}
          kind={balanceDialog.kind}
          target={balanceDialog.target}
          bankAssets={bankAssets}
        />
      )}
    </AppLayout>
  );
}
