import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { differenceInCalendarDays, format } from 'date-fns';
import { ChevronDown } from 'lucide-react';
import type { FundHolding } from '@/hooks/useInvestments';
import { manualRequests, useManualEntry } from '@/hooks/useManualInvestments';
import { useToast } from '@/hooks/use-toast';
import { formatINR } from '@/lib/formatCurrency';
import { PALETTE } from '@/lib/categoryColors';
import { cn } from '@/lib/utils';

const day = (d: string) => format(new Date(`${d}T12:00:00`), 'd MMM yyyy');
const rupee = (n: number) => formatINR(Math.round(n), false);
const signedRupee = (n: number) => `${n > 0 ? '+' : ''}${rupee(n)}`;
const xirrPercent = (rate: number) => `${rate > 0 ? '+' : ''}${(rate * 100).toFixed(2)}%`;
const gainTone = (n: number | null) => (n !== null && n > 0 ? 'text-gold' : 'text-foreground');

/** A balance older than this reads as stale. */
export const STALE_BALANCE_DAYS = 45;

const INTEREST_TEXT = {
  cumulative: 'reinvested',
  simple: 'simple interest',
  payout: 'paid out',
} as const;
const FREQUENCY_TEXT = { monthly: 'monthly', quarterly: 'quarterly', half_yearly: 'half-yearly', yearly: 'yearly' } as const;
const ON_MATURITY_TEXT = {
  pay: 'paid to the account on maturity',
  renew_principal: 'principal renews on maturity, interest paid out',
  renew_all: 'renews with interest on maturity',
} as const;

const actionClass =
  'text-[10px] font-mono uppercase tracking-wider text-primary hover:underline underline-offset-4 transition-colors disabled:opacity-50';

function Bar({ value, maxValue, index }: { value: number | null; maxValue: number; index: number }) {
  const width = maxValue > 0 && value ? (value / maxValue) * 100 : 0;
  return (
    <div className="mt-2 h-1.5 w-full rounded-full bg-muted/20 overflow-hidden">
      <motion.div
        initial={{ width: 0 }}
        animate={{ width: `${width}%` }}
        transition={{ delay: 0.2, duration: 0.5 }}
        className="h-full rounded-full"
        style={{ backgroundColor: PALETTE[index % PALETTE.length] }}
      />
    </div>
  );
}

/** A delete that asks for a second tap instead of a dialog. */
function ConfirmButton({ label, onConfirm, disabled }: { label: string; onConfirm: () => void; disabled?: boolean }) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => (armed ? onConfirm() : setArmed(true))}
      onBlur={() => setArmed(false)}
      className={cn(actionClass, armed && 'text-warning hover:text-warning')}
    >
      {armed ? 'Tap again to delete' : label}
    </button>
  );
}

interface RowShell {
  holding: FundHolding;
  index: number;
  maxValue: number;
  expanded: boolean;
  onToggle: () => void;
}

export function FdRow({
  holding: h,
  index,
  maxValue,
  expanded,
  onToggle,
  onEdit,
  onClose,
}: RowShell & {
  onEdit: () => void;
  onClose: (mode: 'close' | 'renew') => void;
}) {
  const { toast } = useToast();
  const entry = useManualEntry();
  const fd = h.fd;
  const terms = (h.asset.terms ?? {}) as Record<string, unknown>;
  const bank = typeof terms.bank === 'string' ? terms.bank : null;
  const recordedClose = fd?.status === 'closed';
  const gain = h.held ? h.unrealisedGain : h.realisedGain;

  const run = async (request: Parameters<typeof entry.mutateAsync>[0], done: string) => {
    try {
      await entry.mutateAsync(request);
      toast({ title: done });
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : 'Could not save that.', variant: 'destructive' });
    }
  };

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
            <span className="amount text-sm">{h.value !== null ? rupee(h.value) : 'no value'}</span>
            <ChevronDown
              className={cn('w-3.5 h-3.5 self-center text-muted-foreground transition-transform', expanded && 'rotate-180')}
            />
          </span>
        </div>

        {fd ? (
          <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-2xs text-muted-foreground">
            <span className="amount">deposited {rupee(fd.principal)}</span>
            <span className="amount">
              {fd.terms.ratePercent.toFixed(2)}%
              {fd.effectiveRatePercent.toFixed(2) !== fd.terms.ratePercent.toFixed(2) &&
                ` (${fd.effectiveRatePercent.toFixed(2)}% a year)`}
            </span>
            <span>
              {fd.status === 'closed' && fd.closedOn
                ? `closed ${day(fd.closedOn)}`
                : fd.status === 'matured'
                  ? `matured ${day(fd.terms.maturityDate)}`
                  : `matures ${day(fd.terms.maturityDate)}`}
            </span>
            {gain !== null && gain !== 0 && (
              <span className="amount">
                {h.held ? 'interest so far' : 'interest'}{' '}
                <span className={gainTone(gain)}>{signedRupee(gain)}</span>
              </span>
            )}
            {h.held && h.realisedGain ? (
              <span className="amount">
                paid out <span className={gainTone(h.realisedGain)}>{signedRupee(h.realisedGain)}</span>
              </span>
            ) : null}
            {h.xirr !== null && <span className="amount">XIRR {xirrPercent(h.xirr)}</span>}
          </div>
        ) : null}

        <Bar value={h.value} maxValue={maxValue} index={index} />
      </button>

      {fd?.renewalDue && (
        <p className="mt-1.5 text-2xs text-warning">
          Matured on {day(fd.terms.maturityDate)} and set to renew. Record the renewal so its interest keeps counting.
        </p>
      )}
      {fd?.status === 'matured' && !fd.renewalDue && (
        <p className="mt-1.5 text-2xs text-muted-foreground">
          Taken as paid to your account on {day(fd.terms.maturityDate)}. Record the amount received if it differed.
        </p>
      )}
      {h.incompleteHistory && (
        <p className="mt-1.5 text-2xs text-muted-foreground">
          The terms of this deposit could not be read, so it has no value. Edit it to fix them.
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
            <div className="mt-2 pl-3 border-l border-border/50 space-y-1 text-xs text-muted-foreground">
              {fd && (
                <>
                  <p>
                    {bank ? `${bank} · ` : ''}from {day(fd.terms.startDate)} to {day(fd.terms.maturityDate)} ·{' '}
                    {INTEREST_TEXT[fd.terms.interest]}
                    {fd.terms.interest !== 'simple' && !fd.shortTenure && `, ${FREQUENCY_TEXT[fd.terms.frequency]}`}
                    {fd.shortTenure && fd.terms.interest === 'cumulative' && `, simple (under ${fd.terms.convention.simpleBelowDays} days)`} ·{' '}
                    {ON_MATURITY_TEXT[fd.terms.onMaturity]}
                  </p>
                  <p>
                    {fd.terms.interest === 'payout' ? (
                      <>
                        Payouts received so far <span className="amount text-foreground">{rupee(fd.received)}</span>{' '}
                        of <span className="amount">{rupee(fd.payouts.reduce((s, p) => s + p.amount, 0))}</span>
                      </>
                    ) : (
                      <>
                        Maturity amount <span className="amount text-foreground">{rupee(fd.maturityAmount)}</span>
                      </>
                    )}
                    {recordedClose && fd.closedAmount !== null && (
                      <>
                        {' '}
                        · received <span className="amount text-foreground">{rupee(fd.closedAmount)}</span>
                      </>
                    )}
                    {' '}· before TDS
                    {fd.estimate && ' · an estimate: banks differ on part periods'}
                  </p>
                </>
              )}
              <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                <button type="button" className={actionClass} onClick={onEdit}>
                  Edit
                </button>
                {fd && !recordedClose && (
                  <button type="button" className={actionClass} onClick={() => onClose('close')}>
                    {fd.status === 'matured' ? 'Record amount received' : 'Close early'}
                  </button>
                )}
                {fd && !recordedClose && (fd.status === 'matured' || fd.renewalDue) && (
                  <button type="button" className={actionClass} onClick={() => onClose('renew')}>
                    Renew
                  </button>
                )}
                {recordedClose && (
                  <button
                    type="button"
                    className={actionClass}
                    disabled={entry.isPending}
                    onClick={() => run(manualRequests.reopenFd(h.assetId), 'Deposit reopened')}
                  >
                    Reopen
                  </button>
                )}
                <ConfirmButton
                  label="Delete"
                  disabled={entry.isPending}
                  onConfirm={() => run(manualRequests.deleteAsset(h.assetId), 'Deposit deleted')}
                />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

const smsTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });

export function BalanceRow({
  holding: h,
  index,
  maxValue,
  expanded,
  onToggle,
  onAddBalance,
  today,
}: RowShell & { onAddBalance: () => void; today: string }) {
  const { toast } = useToast();
  const entry = useManualEntry();
  const age = h.valueDate ? differenceInCalendarDays(new Date(`${today}T12:00:00`), new Date(`${h.valueDate}T12:00:00`)) : null;
  const stale = age !== null && age > STALE_BALANCE_DAYS;

  const run = async (request: Parameters<typeof entry.mutateAsync>[0], done: string) => {
    try {
      await entry.mutateAsync(request);
      toast({ title: done });
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : 'Could not save that.', variant: 'destructive' });
    }
  };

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
            <span className="amount text-sm">{h.value !== null ? rupee(h.value) : 'no balance'}</span>
            <ChevronDown
              className={cn('w-3.5 h-3.5 self-center text-muted-foreground transition-transform', expanded && 'rotate-180')}
            />
          </span>
        </div>
        <div className="mt-1 text-2xs text-muted-foreground">
          {h.valueDate ? (
            <span className={cn('amount', stale && 'text-warning')}>
              as of {day(h.valueDate)}
              {h.valueFromSms && h.smsBalance && ` · from ${h.smsBalance.bank ?? 'bank'} SMS at ${smsTime(h.smsBalance.at)}`}
            </span>
          ) : (
            <span>no balance entered yet</span>
          )}
          {h.kind === 'ledger' && <span> · entered by hand, so value only</span>}
        </div>
        <Bar value={h.value} maxValue={maxValue} index={index} />
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <div className="mt-2 pl-3 border-l border-border/50">
              {h.balances.map((b) => (
                <div key={`${b.as_of}-${b.source_kind}`} className="grid grid-cols-[6.5rem_1fr_auto] gap-3 py-1 text-xs items-baseline">
                  <span className="amount text-muted-foreground">{day(b.as_of)}</span>
                  <span className="amount text-right">{b.value !== null ? formatINR(b.value, true) : ''}</span>
                  {b.source_kind === 'manual' ? (
                    <ConfirmButton
                      label="Remove"
                      disabled={entry.isPending}
                      onConfirm={() => run(manualRequests.deleteBalance(h.assetId, b.as_of), 'Balance removed')}
                    />
                  ) : b.source_kind === 'sms' ? (
                    <span className="text-2xs text-muted-foreground" title="Read from the bank's SMS">
                      SMS {b.created_at ? smsTime(b.created_at) : ''}
                    </span>
                  ) : (
                    <span />
                  )}
                </div>
              ))}
              <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                <button type="button" className={actionClass} onClick={onAddBalance}>
                  Update balance
                </button>
                {h.asset.identity_key.startsWith('manual:') && (
                  <ConfirmButton
                    label="Delete account"
                    disabled={entry.isPending}
                    onConfirm={() => run(manualRequests.deleteAsset(h.assetId), 'Account deleted')}
                  />
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
