import { useMemo, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { FileUp, Plus, RefreshCw } from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { ImportStatementDialog } from '@/components/investments/ImportStatementDialog';
import { FdCloseDialog, FdDialog } from '@/components/investments/FdDialogs';
import { fdDraftFrom, newFdDraft } from '@/components/investments/fdDraft';
import { BalanceDialog, type BankAsset } from '@/components/investments/BalanceDialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useInvestments, useRefreshPrices, type FundHolding } from '@/hooks/useInvestments';
import type { FdForm, ManualRequest } from '@/hooks/useManualInvestments';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { InvestmentActionsContext, useInvestmentActions, type InvestmentActions } from './investmentActions';


const quietButton =
  'inline-flex items-center gap-1.5 rounded-lg border border-border text-sm text-muted-foreground hover:text-foreground hover:bg-muted/30 transition-colors shrink-0';

/** Refresh, Add and Import, as on the net worth page's header. */
export function InvestmentToolbar({ primary = false }: { primary?: boolean }) {
  const actions = useInvestmentActions();
  const refreshPrices = useRefreshPrices();
  const { toast } = useToast();
  const refresh = () =>
    refreshPrices.mutate(undefined, {
      onSuccess: (failed) => {
        if (failed.length > 0) toast({ title: 'Some prices could not be fetched', description: 'The others are up to date. Try again later.' });
      },
      onError: (err) => toast({ title: 'Could not refresh prices', description: err.message, variant: 'destructive' }),
    });

  return (
    <div className="flex items-center gap-2">
      {!primary && (
        <button
          onClick={refresh}
          disabled={refreshPrices.isPending}
          aria-label="Refresh prices"
          title="Refresh prices"
          className={cn(quietButton, 'justify-center p-2 disabled:opacity-60')}
        >
          <RefreshCw className={cn('w-4 h-4', refreshPrices.isPending && 'animate-spin')} />
        </button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className={cn(quietButton, primary ? 'px-4 py-2 font-medium text-foreground' : 'px-3 py-1.5')}>
            <Plus className="w-4 h-4" /> Add
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onClick={actions.addFd}>Fixed deposit</DropdownMenuItem>
          <DropdownMenuItem onClick={() => actions.addBalance('bank')}>Bank balance</DropdownMenuItem>
          <DropdownMenuItem onClick={() => actions.addBalance('epf')}>EPF balance by hand</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <button
        onClick={actions.openImport}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-lg text-sm transition-colors shrink-0',
          primary ? 'px-4 py-2 bg-primary text-primary-foreground font-medium' : cn(quietButton, 'px-3 py-1.5'),
        )}
      >
        <FileUp className="w-4 h-4" /> {primary ? 'Import a statement' : 'Import'}
      </button>
    </div>
  );
}

/** Shell for the three investment pages: the dialogs live here so any level can open them. */
export default function InvestmentsLayout() {
  const { view } = useInvestments();
  const [importOpen, setImportOpen] = useState(false);
  const [fdDialog, setFdDialog] = useState<{ draft: FdForm; mode: 'add' | 'edit' | 'renew'; before?: ManualRequest[] } | null>(null);
  const [closing, setClosing] = useState<{ holding: FundHolding; mode: 'close' | 'renew' } | null>(null);
  const [balanceDialog, setBalanceDialog] = useState<{ kind: 'bank' | 'epf'; target?: { assetId: string; name: string } } | null>(null);

  const bankAssets: BankAsset[] = (view?.holdings ?? [])
    .filter((h) => h.asset.asset_class === 'bank')
    .map((h) => {
      const t = (h.asset.terms ?? {}) as Record<string, unknown>;
      return {
        assetId: h.assetId,
        bank: typeof t.bank === 'string' ? t.bank : null,
        last4: typeof t.last4 === 'string' ? t.last4 : null,
      };
    });

  const actions = useMemo<InvestmentActions>(
    () => ({
      openImport: () => setImportOpen(true),
      addFd: () => setFdDialog({ draft: newFdDraft(), mode: 'add' }),
      editFd: (h) => setFdDialog({ draft: fdDraftFrom(h), mode: 'edit' }),
      closeFd: (h, mode) => setClosing({ holding: h, mode }),
      addBalance: (kind, target) => setBalanceDialog({ kind, target }),
    }),
    [],
  );

  return (
    <InvestmentActionsContext.Provider value={actions}>
      <AppLayout>
        <div className="px-5 pt-safe pb-4 page-shell">
          <Outlet />
        </div>
      </AppLayout>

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
    </InvestmentActionsContext.Provider>
  );
}
