import { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ComboboxSelect } from '@/components/ui/ComboboxSelect';
import { useToast } from '@/hooks/use-toast';
import { useBankAccounts } from '@/hooks/useBankAccounts';
import {
  manualRequests,
  useManualEntry,
  type FdForm,
  type ManualRequest,
} from '@/hooks/useManualInvestments';
import type { FundHolding } from '@/hooks/useInvestments';
import {
  addMonths,
  daysBetween,
  fdFigures,
  type FdDayBasis,
  type FdFrequency,
  type FdInterest,
  type FdOnMaturity,
  type FdTerms,
} from '@/lib/fdMath';
import { formatINR } from '@/lib/formatCurrency';
import { addDays, fdDraftFrom, today } from './fdDraft';

const labelClass = 'text-2xs font-mono uppercase tracking-wider text-muted-foreground';
const day = (d: string) => format(new Date(`${d}T12:00:00`), 'd MMM yyyy');
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONEY = /^\d+(\.\d{1,2})?$/;


const FREQUENCY_WORD: Record<FdFrequency, string> = {
  monthly: 'monthly',
  quarterly: 'quarterly',
  half_yearly: 'half-yearly',
  yearly: 'yearly',
};
const PAYOUT_WORD: Record<FdFrequency, string> = {
  monthly: 'every month',
  quarterly: 'every quarter',
  half_yearly: 'every half-year',
  yearly: 'every year',
};

interface FdDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  draft: FdForm;
  mode: 'add' | 'edit' | 'renew';
  /** Sent first, in the same save: closing the deposit being renewed. */
  before?: ManualRequest[];
}

export function FdDialog({ open, onOpenChange, draft, mode, before = [] }: FdDialogProps) {
  const { toast } = useToast();
  const save = useManualEntry();
  const { data: accounts = [] } = useBankAccounts();

  const [bank, setBank] = useState('');
  const [label, setLabel] = useState('');
  const [principal, setPrincipal] = useState('');
  const [startDate, setStartDate] = useState('');
  const [maturityDate, setMaturityDate] = useState('');
  const [tenureMonths, setTenureMonths] = useState('');
  const [tenureDays, setTenureDays] = useState('');
  const [rate, setRate] = useState('');
  const [interest, setInterest] = useState<FdInterest>('cumulative');
  const [frequency, setFrequency] = useState<FdFrequency>('quarterly');
  const [dayBasis, setDayBasis] = useState<FdDayBasis>('365');
  const [onMaturity, setOnMaturity] = useState<FdOnMaturity>('pay');

  useEffect(() => {
    if (!open) return;
    setBank(draft.bank);
    setLabel(draft.label ?? '');
    setPrincipal(draft.principal > 0 ? String(draft.principal) : '');
    setStartDate(draft.start_date);
    setMaturityDate(draft.maturity_date);
    setTenureMonths('');
    setTenureDays('');
    setRate(draft.rate > 0 ? String(draft.rate) : '');
    setInterest(draft.interest);
    setFrequency(draft.frequency);
    setDayBasis(draft.day_basis);
    setOnMaturity(draft.on_maturity);
    save.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, draft]);

  const applyTenure = (start: string, months: string, days: string) => {
    if (!DATE.test(start) || (months === '' && days === '')) return;
    setMaturityDate(addDays(addMonths(start, Number(months) || 0), Number(days) || 0));
  };

  const bankOptions = useMemo(
    () => [...new Set(accounts.map((a) => a.bankName).filter(Boolean))].sort(),
    [accounts],
  );

  const principalValue = MONEY.test(principal) ? Number(principal) : NaN;
  const rateValue = Number(rate);
  const problems: string[] = [];
  if (!bank.trim()) problems.push('Name the bank.');
  if (!(principalValue > 0)) problems.push('Enter the amount deposited, in rupees with up to 2 decimals.');
  if (!DATE.test(startDate) || !DATE.test(maturityDate)) problems.push('Enter both dates.');
  else if (maturityDate <= startDate) problems.push('Maturity must be after the start date.');
  if (!(rateValue > 0 && rateValue <= 50)) problems.push('Enter the interest rate, % a year.');
  const valid = problems.length === 0;

  const terms: FdTerms | null = valid
    ? {
        startDate,
        maturityDate,
        ratePercent: rateValue,
        interest,
        frequency,
        dayBasis,
        onMaturity,
      }
    : null;
  const figures = terms ? fdFigures(principalValue, terms, maturityDate) : null;

  const submit = async () => {
    if (!terms) return;
    const form: FdForm = {
      ...draft,
      bank: bank.trim(),
      label: label.trim() || undefined,
      principal: principalValue,
      start_date: startDate,
      maturity_date: maturityDate,
      rate: rateValue,
      interest,
      frequency,
      day_basis: dayBasis,
      on_maturity: onMaturity,
    };
    try {
      await save.mutateAsync([...before, manualRequests.saveFd(form)]);
      toast({ title: mode === 'edit' ? 'Deposit updated' : mode === 'renew' ? 'Deposit renewed' : 'Deposit added' });
      onOpenChange(false);
    } catch {
      // Shown inline from save.error.
    }
  };

  const title = mode === 'edit' ? 'Edit fixed deposit' : mode === 'renew' ? 'Renew fixed deposit' : 'Add a fixed deposit';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-heading font-normal text-2xl">{title}</DialogTitle>
          <DialogDescription>
            {mode === 'renew'
              ? 'The old deposit closes with the amount received; this one starts from it. Change anything the bank changed.'
              : 'Copy the figures from the deposit advice. Interest is worked out from these, before TDS.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className={labelClass}>Bank</Label>
              <ComboboxSelect value={bank} onChange={setBank} options={bankOptions} placeholder="Pick or type" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fd-label" className={labelClass}>
                Label (optional)
              </Label>
              <Input id="fd-label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="fd-principal" className={labelClass}>
                Amount deposited (₹)
              </Label>
              <Input
                id="fd-principal"
                inputMode="decimal"
                className="font-mono"
                value={principal}
                onChange={(e) => setPrincipal(e.target.value.replace(/[,\s₹]/g, ''))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fd-rate" className={labelClass}>
                Rate (% a year)
              </Label>
              <Input
                id="fd-rate"
                inputMode="decimal"
                className="font-mono"
                value={rate}
                onChange={(e) => setRate(e.target.value.replace(/[%\s]/g, ''))}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="fd-start" className={labelClass}>
                Start date
              </Label>
              <Input
                id="fd-start"
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  applyTenure(e.target.value, tenureMonths, tenureDays);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fd-maturity" className={labelClass}>
                Maturity date
              </Label>
              <Input
                id="fd-maturity"
                type="date"
                value={maturityDate}
                onChange={(e) => {
                  setMaturityDate(e.target.value);
                  setTenureMonths('');
                  setTenureDays('');
                }}
              />
            </div>
          </div>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span>or a tenure of</span>
            <Input
              aria-label="Tenure months"
              inputMode="numeric"
              className="w-16 h-8 font-mono"
              value={tenureMonths}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, '');
                setTenureMonths(v);
                applyTenure(startDate, v, tenureDays);
              }}
            />
            <span>months</span>
            <Input
              aria-label="Tenure days"
              inputMode="numeric"
              className="w-16 h-8 font-mono"
              value={tenureDays}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, '');
                setTenureDays(v);
                applyTenure(startDate, tenureMonths, v);
              }}
            />
            <span>days</span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className={labelClass}>Interest</Label>
              <Select value={interest} onValueChange={(v) => setInterest(v as FdInterest)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cumulative">Reinvested, paid at maturity</SelectItem>
                  <SelectItem value="payout">Paid out as it is earned</SelectItem>
                  <SelectItem value="simple">Simple, paid at maturity</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {interest !== 'simple' && (
              <div className="space-y-1.5">
                <Label className={labelClass}>{interest === 'payout' ? 'Paid' : 'Compounded'}</Label>
                <Select value={frequency} onValueChange={(v) => setFrequency(v as FdFrequency)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(['monthly', 'quarterly', 'half_yearly', 'yearly'] as const).map((f) => (
                      <SelectItem key={f} value={f}>
                        {interest === 'payout' ? PAYOUT_WORD[f] : FREQUENCY_WORD[f]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className={labelClass}>On maturity</Label>
              <Select value={onMaturity} onValueChange={(v) => setOnMaturity(v as FdOnMaturity)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pay">Paid to my account</SelectItem>
                  <SelectItem value="renew_principal">Renew the principal, pay the interest</SelectItem>
                  <SelectItem value="renew_all">Renew principal and interest</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className={labelClass}>Days in a year</Label>
              <Select value={dayBasis} onValueChange={(v) => setDayBasis(v as FdDayBasis)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="365">Always 365</SelectItem>
                  <SelectItem value="actual">366 in a leap year</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {figures && terms && (
            <div className="border-t border-border/60 pt-3 space-y-1 text-sm">
              {interest === 'payout' ? (
                <p>
                  Pays{' '}
                  <span className="amount text-gold">{formatINR(figures.payouts[0]?.amount ?? 0, true)}</span>{' '}
                  {PAYOUT_WORD[frequency]}, then returns{' '}
                  <span className="amount">{formatINR(principalValue, true)}</span> on {day(maturityDate)}.
                </p>
              ) : (
                <p>
                  Pays <span className="amount">{formatINR(figures.maturityAmount, true)}</span> on{' '}
                  {day(maturityDate)}: interest{' '}
                  <span className="amount text-gold">
                    {formatINR(figures.maturityAmount - principalValue, true)}
                  </span>
                  , before TDS.
                </p>
              )}
              <p className="text-2xs text-muted-foreground">
                {rateValue.toFixed(2)}% stated
                {figures.effectiveRatePercent.toFixed(2) !== rateValue.toFixed(2) &&
                  ` · ${figures.effectiveRatePercent.toFixed(2)}% a year ${
                    interest === 'payout' ? 'as paid out' : 'with compounding'
                  }`}
                {' · '}
                {daysBetween(startDate, maturityDate)} days
              </p>
              {figures.shortTenure && interest === 'cumulative' && (
                <p className="text-2xs text-muted-foreground">
                  Under 6 months, so it earns simple interest, as banks pay it.
                </p>
              )}
              {figures.estimate && (
                <p className="text-2xs text-muted-foreground">
                  Banks differ on part periods and on half-yearly or yearly payouts, so this can be
                  off by a few rupees. Correct it when you close the deposit.
                </p>
              )}
            </div>
          )}

          {save.error && (
            <p className="text-sm border-l-2 border-warning pl-3">{save.error.message}</p>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!valid || save.isPending} title={problems[0]}>
            {save.isPending ? 'Saving…' : mode === 'renew' ? 'Renew' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface FdCloseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  holding: FundHolding;
  mode: 'close' | 'renew';
  /** Renew: the close request and the new deposit's starting form, for FdDialog. */
  onRenew: (draft: FdForm, before: ManualRequest[]) => void;
}

/** Records what the bank actually paid. For a renewal, that amount seeds the next deposit. */
export function FdCloseDialog({ open, onOpenChange, holding, mode, onRenew }: FdCloseDialogProps) {
  const { toast } = useToast();
  const save = useManualEntry();
  const fd = holding.fd;
  const [date, setDate] = useState('');
  const [amount, setAmount] = useState('');

  const expectedOn = (onDate: string): number => {
    if (!fd) return 0;
    if (onDate >= fd.terms.maturityDate) {
      const lastPayout = fd.payouts.find((p) => p.date === fd.terms.maturityDate)?.amount ?? 0;
      return fd.maturityAmount + lastPayout;
    }
    return fdFigures(fd.principal, fd.terms, onDate).accruedValue;
  };

  useEffect(() => {
    if (!open || !fd) return;
    const initial = today() < fd.terms.maturityDate ? today() : fd.terms.maturityDate;
    setDate(initial);
    setAmount(expectedOn(initial).toFixed(2));
    save.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, fd]);

  if (!fd) return null;

  const amountValue = MONEY.test(amount) ? Number(amount) : NaN;
  const valid = DATE.test(date) && date >= fd.terms.startDate && amountValue > 0;
  const early = DATE.test(date) && date < fd.terms.maturityDate;

  const submit = async () => {
    if (!valid) return;
    const close = manualRequests.closeFd(holding.assetId, date, amountValue);
    if (mode === 'renew') {
      const previous = fdDraftFrom(holding);
      if (!previous) return;
      const tenureDays = daysBetween(fd.terms.startDate, fd.terms.maturityDate);
      const principal = fd.terms.onMaturity === 'renew_principal' ? fd.principal : amountValue;
      onRenew(
        {
          ...previous,
          asset_id: crypto.randomUUID(),
          principal,
          start_date: date,
          maturity_date: addDays(date, tenureDays),
          renewed_from: holding.assetId,
        },
        [close],
      );
      onOpenChange(false);
      return;
    }
    try {
      await save.mutateAsync(close);
      toast({ title: 'Deposit closed' });
      onOpenChange(false);
    } catch {
      // Shown inline from save.error.
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-heading font-normal text-2xl">
            {mode === 'renew' ? 'Renew this deposit' : 'Close this deposit'}
          </DialogTitle>
          <DialogDescription>
            Enter what reached your account, after TDS and any penalty for closing early. The
            figure below is the estimate before TDS.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="fd-close-date" className={labelClass}>
              {mode === 'renew' ? 'Renewed on' : 'Closed on'}
            </Label>
            <Input
              id="fd-close-date"
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                if (DATE.test(e.target.value)) setAmount(expectedOn(e.target.value).toFixed(2));
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fd-close-amount" className={labelClass}>
              Amount received (₹)
            </Label>
            <Input
              id="fd-close-amount"
              inputMode="decimal"
              className="font-mono"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[,\s₹]/g, ''))}
            />
          </div>
        </div>
        {early && (
          <p className="text-2xs text-muted-foreground">
            Before maturity, on {day(fd.terms.maturityDate)}: banks usually pay a lower rate when a
            deposit is broken.
          </p>
        )}
        {save.error && <p className="text-sm border-l-2 border-warning pl-3">{save.error.message}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!valid || save.isPending}>
            {mode === 'renew' ? 'Next: the new deposit' : save.isPending ? 'Saving…' : 'Close deposit'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
