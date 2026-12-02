import { useRef, useState } from 'react';
import { format } from 'date-fns';
import {
  useCommitStatementImport,
  usePreviewStatementImport,
  StatementImportError,
  MAX_STATEMENT_BYTES,
  type ImportPreview,
  type ImportRefusal,
} from '@/hooks/useInvestments';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const day = (d: string) => format(new Date(`${d}T12:00:00`), 'd MMM yyyy');

const KIND_LABEL: Record<string, string> = {
  cas_detailed: 'Detailed mutual fund statement',
  groww_orders: 'Groww stock order history',
  groww_holdings: 'Groww stock holdings',
  indmoney_trades: 'INDmoney US trades',
  indmoney_holdings: 'INDmoney US holdings',
  groww_contract_note: 'Groww contract note',
  epf_passbook: 'EPF passbook',
  coindcx_trades: 'CoinDCX trade report',
  cdsl_cas: 'CDSL statement',
};

const describeStatement = (s: ImportPreview['statement']) => {
  const label = KIND_LABEL[s.kind] ?? 'Statement';
  if (s.kind === 'groww_contract_note') return `${label} for ${day(s.period_end)}.`;
  return s.period_start === s.period_end
    ? `${label} as of ${day(s.period_end)}.`
    : `${label}, ${day(s.period_start)} to ${day(s.period_end)}.`;
};
const rows = (n: number) => `${n} row${n === 1 ? '' : 's'}`;
const labelClass = 'text-2xs font-mono uppercase tracking-wider text-muted-foreground';

function Refusals({ items }: { items: ImportRefusal[] }) {
  if (items.length === 0) return null;
  return (
    <div className="border-l-2 border-warning pl-3 py-1 space-y-1.5">
      <p className="text-sm font-medium">This statement cannot be imported</p>
      <ul className="space-y-1">
        {items.map((r, i) => (
          <li key={`${r.code}-${i}`} className="text-sm text-muted-foreground leading-relaxed">
            {r.message}
          </li>
        ))}
      </ul>
      <p className="text-2xs text-muted-foreground">Nothing has been saved.</p>
    </div>
  );
}

export function ImportStatementDialog({ open, onOpenChange }: Props) {
  const { toast } = useToast();
  const previewImport = usePreviewStatementImport();
  const commitImport = useCommitStatementImport();

  // The file and its password live here only, and are dropped when the dialog
  // closes. They are sent again on confirm because the server keeps nothing.
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [commitRefusals, setCommitRefusals] = useState<ImportRefusal[]>([]);
  /** Bumped on close, so a reply that lands after it is dropped. */
  const session = useRef(0);

  const close = () => {
    session.current += 1;
    setFile(null);
    setPassword('');
    setPreview(null);
    setFailure(null);
    setCommitRefusals([]);
    previewImport.reset();
    commitImport.reset();
    onOpenChange(false);
  };

  const tooLarge = !!file && file.size > MAX_STATEMENT_BYTES;
  const pending = previewImport.isPending || commitImport.isPending;
  const refusals = commitRefusals.length > 0 ? commitRefusals : (preview?.refusals ?? []);
  const refused = refusals.length > 0;

  const describe = (e: unknown) =>
    e instanceof Error ? e.message : 'The import failed. Nothing was saved.';

  const runPreview = async () => {
    if (!file) return;
    const started = session.current;
    setFailure(null);
    try {
      const result = await previewImport.mutateAsync({ file, password });
      if (session.current === started) setPreview(result);
    } catch (e) {
      if (session.current === started) setFailure(describe(e));
    }
  };

  const runCommit = async () => {
    if (!file || !preview || refused) return;
    const started = session.current;
    setFailure(null);
    try {
      const result = await commitImport.mutateAsync({ file, password });
      toast({
        title:
          result.added === 0 && !result.upgraded
            ? 'Nothing new in this file'
            : `${rows(result.added)} imported`,
        description:
          [
            result.upgraded ? `${rows(result.upgraded)} updated with more exact figures.` : '',
            result.skipped > 0 ? `${rows(result.skipped)} were already present.` : '',
          ]
            .filter(Boolean)
            .join(' ') || undefined,
      });
      if (session.current === started) close();
    } catch (e) {
      if (session.current !== started) return;
      if (e instanceof StatementImportError && e.refusals.length > 0) {
        setCommitRefusals(e.refusals);
      } else {
        setFailure(describe(e));
      }
    }
  };

  const startOver = () => {
    setPreview(null);
    setFailure(null);
    setCommitRefusals([]);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent className="glass-elevated border-border/50 max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-heading font-normal text-2xl">Import a statement</DialogTitle>
          <DialogDescription>
            {preview
              ? `${describeStatement(preview.statement)} Check it, then confirm.`
              : 'A detailed CAMS + KFintech statement, a Groww contract note or an EPF passbook (PDF), a Groww stock order history or holdings file, an INDmoney trades or holdings report, or a CoinDCX trade report (.xlsx).'}
          </DialogDescription>
        </DialogHeader>

        {!preview ? (
          <div className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="inv-file" className={labelClass}>
                File
              </Label>
              <Input
                id="inv-file"
                type="file"
                accept="application/pdf,.pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,.xlsx"
                disabled={pending}
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setFailure(null);
                }}
              />
              {tooLarge && (
                <p className="text-2xs text-warning">
                  That file is too large to send. Statements up to 3.5 MB are accepted.
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="inv-password" className={labelClass}>
                Password, for a PDF
              </Label>
              <Input
                id="inv-password"
                type="password"
                autoComplete="off"
                value={password}
                disabled={pending}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && file && !tooLarge && !pending) runPreview();
                }}
              />
              <p className="text-2xs text-muted-foreground">
                The one you chose when requesting the statement; a Groww contract note uses your
                PAN, and an EPF passbook the password EPFO set for it. Used to read the file and
                never stored. Spreadsheets need none.
              </p>
            </div>

            {failure && <p className="text-sm text-warning">{failure}</p>}
          </div>
        ) : (
          <div className="space-y-5 min-w-0">
            <p className="text-sm">
              <span className="amount">{preview.new_count}</span> new
              <span className="text-muted-foreground">
                {preview.upgrade_count > 0 && (
                  <>
                    {' · '}
                    <span className="amount">{preview.upgrade_count}</span> replacing less exact rows
                  </>
                )}
                {' · '}
                <span className="amount">{preview.existing_count}</span> already present
                {' · '}
                <span className="amount">{preview.funds.length}</span> holding
                {preview.funds.length === 1 ? '' : 's'}
              </span>
            </p>

            <Refusals items={refusals} />

            {!refused && preview.notes.length > 0 && (
              <ul className="border-l-2 border-border pl-3 py-1 space-y-1">
                {preview.notes.map((n, i) => (
                  <li key={`${n.code}-${i}`} className="text-sm text-muted-foreground leading-relaxed">
                    {n.message}
                  </li>
                ))}
              </ul>
            )}

            <div>
              {preview.funds.map((f) => (
                <div
                  key={`${f.isin ?? f.name}|${f.account_ref}`}
                  className="py-2.5 border-b border-border/50 last:border-b-0"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-sm truncate">{f.name}</span>
                    <span className="amount text-2xs text-muted-foreground shrink-0">
                      <span className={cn(f.new_count > 0 && 'text-foreground')}>
                        {f.new_count} new
                      </span>
                      {f.upgrade_count > 0 && ` · ${f.upgrade_count} replacing`}
                      {' · '}
                      {f.existing_count} present
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between gap-3 text-2xs">
                    <span className="amount text-muted-foreground truncate">
                      {f.account_ref
                        ? `${preview.statement.kind === 'cas_detailed' ? 'folio' : 'account'} ${f.account_ref}`
                        : ''}
                    </span>
                    {preview.statement.kind === 'epf_passbook' ? (
                      <span className="text-muted-foreground shrink-0 text-right">
                        every year matches its printed totals and today's balance
                      </span>
                    ) : f.reconciled === null ? (
                      <span
                        className={cn(
                          'amount shrink-0',
                          f.short ? 'text-warning' : 'text-muted-foreground',
                        )}
                      >
                        {f.derived_units} units after import
                      </span>
                    ) : f.reconciled ? (
                      <span className="amount text-muted-foreground shrink-0">
                        {f.closing_units} units, matches the statement
                      </span>
                    ) : (
                      <span className="amount text-warning shrink-0 text-right">
                        units do not add up: statement closes at {f.closing_units}, rows give{' '}
                        {f.derived_units}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {failure && <p className="text-sm text-warning">{failure}</p>}
          </div>
        )}

        <DialogFooter>
          {preview ? (
            <>
              <Button variant="ghost" onClick={startOver} disabled={pending}>
                Choose another file
              </Button>
              {refused ? (
                <Button variant="ghost" onClick={close}>
                  Close
                </Button>
              ) : (
                <Button onClick={runCommit} disabled={pending}>
                  {commitImport.isPending
                    ? 'Importing...'
                    : preview.new_count + preview.upgrade_count === 0
                      ? 'Confirm, nothing new'
                      : `Import ${rows(preview.new_count + preview.upgrade_count)}`}
                </Button>
              )}
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button onClick={runPreview} disabled={!file || tooLarge || pending}>
                {previewImport.isPending ? 'Reading...' : 'Preview'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
