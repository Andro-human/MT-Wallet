import { useMemo, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { CreateCategoryDialog } from './CreateCategoryDialog';
import { useCategories } from '@/hooks/useCategories';
import { EMPTY_PARTS, useTransactionParts } from '@/hooks/useTransactionParts';
import { useSetTransactionParts } from '@/hooks/useSetTransactionParts';
import { useToast } from '@/hooks/use-toast';
import { formatINR } from '@/lib/formatCurrency';
import { toPaise } from '@/lib/splitMath';
import {
  MAX_LABEL,
  MAX_PARTS,
  categoriesByLabel,
  checkSplit,
  footerLine,
  initialRows,
  problemMessage,
  toPayload,
  type DraftPart,
} from '@/lib/splitEditor';
import { cn } from '@/lib/utils';

const NONE = '__none__';
const NEW = '__new__';

const RUPEE_FIGURE = /(₹[\d,]+(?:\.\d+)?)/;

function WithAmounts({ text }: { text: string }) {
  return (
    <>
      {text.split(RUPEE_FIGURE).map((piece, i) =>
        i % 2 === 1 ? (
          <span key={i} className="amount">
            {piece}
          </span>
        ) : (
          piece
        ),
      )}
    </>
  );
}

export interface SplittableTransaction {
  id: string;
  amount: number | string;
  notes: string | null;
  category_id: string | null;
}

interface SplitTransactionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  transaction: SplittableTransaction;
}

export function SplitTransactionDialog({ open, onOpenChange, transaction }: SplitTransactionDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass-elevated border-border/50 max-w-md max-h-[90vh] overflow-y-auto">
        <SplitEditor transaction={transaction} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

type Row = DraftPart & { key: number };

/** Mounted with the dialog, so every opening starts from the saved split or the note. */
function SplitEditor({ transaction, onDone }: { transaction: SplittableTransaction; onDone: () => void }) {
  const { toast } = useToast();
  const { data: categories = [] } = useCategories();
  const { data: partsByTxn = EMPTY_PARTS } = useTransactionParts();
  const setParts = useSetTransactionParts();

  const saved = partsByTxn[transaction.id];
  const isEdit = !!saved && saved.length > 0;
  const totalPaise = toPaise(transaction.amount);

  const nextKey = useRef(0);
  const [rows, setRows] = useState<Row[]>(() =>
    initialRows({
      note: transaction.notes,
      categoryId: transaction.category_id,
      saved,
      remembered: categoriesByLabel(partsByTxn),
    }).map((row) => ({ ...row, key: nextKey.current++ })),
  );
  const [creatingFor, setCreatingFor] = useState<number | null>(null);

  const check = useMemo(() => checkSplit(totalPaise, rows), [totalPaise, rows]);
  const problem = check.problem;

  const options = useMemo(
    () => [
      { value: NONE, label: 'No category' },
      ...categories.map((c) => ({ value: c.id, label: c.name, icon: c.icon })),
      { value: NEW, label: 'New category…', icon: '+' },
    ],
    [categories],
  );

  const update = (key: number, patch: Partial<DraftPart>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const pickCategory = (key: number, value: string) => {
    if (value === NEW) setCreatingFor(key);
    else update(key, { categoryId: value === NONE ? null : value });
  };

  const addRow = () =>
    setRows((current) => [
      ...current,
      { key: nextKey.current++, label: '', categoryId: transaction.category_id, amount: '' },
    ]);

  const fit = () => {
    if (problem?.kind !== 'mismatch' || !problem.fitted) return;
    const fitted = problem.fitted;
    setRows((current) => current.map((row, i) => ({ ...row, amount: String(fitted[i] / 100) })));
  };

  const save = async () => {
    if (problem || !check.amounts) return;
    try {
      await setParts.mutateAsync({ transactionId: transaction.id, parts: toPayload(rows, check.amounts) });
      toast({ title: isEdit ? 'Split updated' : 'Split saved' });
      onDone();
    } catch (error) {
      toast({
        title: 'Could not save the split',
        description: error instanceof Error ? error.message : (error as { message?: string })?.message,
        variant: 'destructive',
      });
    }
  };

  const flagged = (kind: 'amount' | 'label', index: number) =>
    problem?.kind === kind && problem.rows.includes(index);

  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-lg font-semibold">{isEdit ? 'Edit split' : 'Split transaction'}</DialogTitle>
        <DialogDescription className="text-xs">
          Each part counts in its own category. Leave an amount blank and it shares what is left.
        </DialogDescription>
      </DialogHeader>

      <div>
        {rows.map((row, i) => (
          <div key={row.key} className="space-y-2 border-b border-border/50 py-3 first:pt-0">
            <div className="flex items-center gap-2">
              <Input
                aria-label={`Part ${i + 1} name`}
                value={row.label}
                maxLength={MAX_LABEL}
                onChange={(e) => update(row.key, { label: e.target.value })}
                placeholder={`Part ${i + 1}`}
                className="h-10 flex-1 min-w-0 bg-muted/30 border-border/50 rounded-xl"
              />
              <div className="relative w-28 shrink-0">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                  ₹
                </span>
                <Input
                  aria-label={`Part ${i + 1} amount`}
                  aria-invalid={flagged('amount', i) || undefined}
                  value={row.amount}
                  inputMode="decimal"
                  onChange={(e) => update(row.key, { amount: e.target.value })}
                  placeholder={check.amounts ? formatINR(check.amounts[i] / 100, true).replace('₹', '') : ''}
                  className={cn(
                    'h-10 pl-6 text-right font-mono bg-muted/30 border-border/50 rounded-xl',
                    flagged('amount', i) && 'border-warning',
                  )}
                />
              </div>
              <button
                type="button"
                aria-label={`Remove part ${i + 1}`}
                disabled={rows.length <= 2}
                onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                className="flex h-10 w-8 shrink-0 items-center justify-center text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:text-border"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <SearchableSelect
              value={row.categoryId ?? NONE}
              onValueChange={(value) => pickCategory(row.key, value)}
              options={options}
            />
          </div>
        ))}

        <button
          type="button"
          onClick={addRow}
          disabled={rows.length >= MAX_PARTS}
          className="mt-3 flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:text-border"
        >
          <Plus className="h-3.5 w-3.5" />
          Add a part
        </button>
      </div>

      <div className="space-y-2">
        <p className="font-mono text-xs text-muted-foreground">{footerLine(totalPaise, check)}</p>
        {problem && (
          <p role="status" className={cn('text-xs', problem.kind === 'label' ? 'text-muted-foreground' : 'text-warning')}>
            <WithAmounts text={problemMessage(problem, totalPaise)} />
          </p>
        )}
        {problem?.kind === 'mismatch' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={fit}
            disabled={!problem.fitted}
            className="rounded-xl border-border/50"
          >
            Fit to <span className="amount">{formatINR(totalPaise / 100, true)}</span>
          </Button>
        )}
      </div>

      <div className="flex gap-3 pt-2">
        <Button variant="outline" className="flex-1 rounded-xl border-border/50" onClick={onDone}>
          Cancel
        </Button>
        <Button className="flex-1 rounded-xl" onClick={save} disabled={!!problem || setParts.isPending}>
          {setParts.isPending ? 'Saving...' : 'Save split'}
        </Button>
      </div>

      <CreateCategoryDialog
        open={creatingFor !== null}
        onOpenChange={(next) => !next && setCreatingFor(null)}
        onCreated={(categoryId) => {
          if (creatingFor !== null) update(creatingFor, { categoryId });
          setCreatingFor(null);
        }}
      />
    </>
  );
}
