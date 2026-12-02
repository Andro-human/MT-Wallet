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
import { DateField } from '@/components/ui/date-picker';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { ComboboxSelect } from '@/components/ui/ComboboxSelect';
import { CreateBankAccountDialog } from '@/components/transactions/CreateBankAccountDialog';
import { useToast } from '@/hooks/use-toast';
import { useBankAccounts, type BankAccountInfo } from '@/hooks/useBankAccounts';
import { manualRequests, useManualEntry, type ManualRequest } from '@/hooks/useManualInvestments';
import { cleanLast4 } from '@/lib/bankDisplay';

const labelClass = 'text-2xs font-mono uppercase tracking-wider text-muted-foreground';
const MONEY = /^-?\d+(\.\d{1,2})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface BankAsset {
  assetId: string;
  bank: string | null;
  last4: string | null;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: 'bank' | 'epf';
  /** An existing account to add a balance to; the account picker is skipped. */
  target?: { assetId: string; name: string } | null;
  /** Bank accounts already tracked here, so picking one reuses its asset. */
  bankAssets: BankAsset[];
}

const sameAccount = (account: BankAccountInfo, asset: BankAsset) =>
  account.rawAccounts.some(
    (raw) =>
      raw.bankName.trim().toLowerCase() === (asset.bank ?? '').trim().toLowerCase() &&
      cleanLast4(raw.accountLast4) === cleanLast4(asset.last4),
  );

export function BalanceDialog({ open, onOpenChange, kind, target, bankAssets }: Props) {
  const { toast } = useToast();
  const save = useManualEntry();
  const { data: accounts = [] } = useBankAccounts();

  const [account, setAccount] = useState('');
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [asOf, setAsOf] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAccount('');
    setName(kind === 'epf' ? 'EPF' : '');
    setValue('');
    setAsOf(format(new Date(), 'yyyy-MM-dd'));
    save.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind]);

  const options = useMemo(
    () => accounts.map((a) => ({ value: a.technicalDisplay, label: a.display })),
    [accounts],
  );
  const picked = accounts.find((a) => a.technicalDisplay === account) ?? null;

  const amount = MONEY.test(value) ? Number(value) : NaN;
  const valid =
    Number.isFinite(amount) &&
    DATE.test(asOf) &&
    (target ? true : kind === 'bank' ? picked !== null : name.trim().length > 0);

  const submit = async () => {
    if (!valid) return;
    const requests: ManualRequest[] = [];
    let assetId = target?.assetId ?? null;
    if (!assetId && kind === 'bank' && picked) {
      assetId = bankAssets.find((a) => sameAccount(picked, a))?.assetId ?? null;
      if (!assetId) {
        assetId = crypto.randomUUID();
        const last4 = cleanLast4(picked.accountLast4);
        requests.push(
          manualRequests.saveAccount({
            asset_id: assetId,
            asset_class: 'bank',
            name: picked.display,
            bank: picked.bankName,
            last4: /^\d{4}$/.test(last4) ? last4 : undefined,
          }),
        );
      }
    }
    if (!assetId) {
      assetId = crypto.randomUUID();
      requests.push(manualRequests.saveAccount({ asset_id: assetId, asset_class: 'epf', name: name.trim() }));
    }
    requests.push(manualRequests.saveBalance(assetId, asOf, amount));
    try {
      await save.mutateAsync(requests);
      toast({ title: 'Balance saved' });
      onOpenChange(false);
    } catch {
      // Shown inline from save.error.
    }
  };

  return (
    <>
      <Dialog open={open && !creating} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="font-heading font-normal text-2xl">
              {target ? `Balance of ${target.name}` : kind === 'bank' ? 'Add a bank balance' : 'Add an EPF balance'}
            </DialogTitle>
            <DialogDescription>
              {kind === 'bank'
                ? 'Counted in net worth, never in invested or returns. A second balance on the same date replaces the first.'
                : 'For a PF the passbook cannot cover, such as an employer-run trust. It counts in value only, since a balance alone has no contribution history.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {!target && kind === 'bank' && (
              <div className="space-y-1.5">
                <Label className={labelClass}>Account</Label>
                <ComboboxSelect
                  value={account}
                  onChange={setAccount}
                  options={options}
                  allowCustom={false}
                  placeholder="Pick an account"
                />
                <button
                  type="button"
                  onClick={() => setCreating(true)}
                  className="text-[10px] font-mono uppercase tracking-wider text-primary hover:underline underline-offset-4 transition-colors"
                >
                  Add an account
                </button>
              </div>
            )}
            {!target && kind === 'epf' && (
              <div className="space-y-1.5">
                <Label htmlFor="epf-name" className={labelClass}>
                  Name
                </Label>
                <Input id="epf-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="balance-value" className={labelClass}>
                  Balance (₹)
                </Label>
                <Input
                  id="balance-value"
                  inputMode="decimal"
                  className="font-mono"
                  value={value}
                  onChange={(e) => setValue(e.target.value.replace(/[,\s₹]/g, ''))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="balance-date" className={labelClass}>
                  As of
                </Label>
                <DateField id="balance-date" value={asOf} onChange={setAsOf} />
              </div>
            </div>
            {save.error && <p className="text-sm border-l-2 border-warning pl-3">{save.error.message}</p>}
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={!valid || save.isPending}>
              {save.isPending ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <CreateBankAccountDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(display) => setAccount(display)}
      />
    </>
  );
}
