import { Link } from 'react-router-dom';
import { formatINR } from '@/lib/formatCurrency';
import { splitBreakdown } from '@/lib/splitDisplay';
import type { SplitPart } from '@/lib/splitMath';

interface SplitCardProps {
  parts: SplitPart[];
  /** What the bank charged. */
  amount: number;
  /** The same after refunds: what the parts are counted against. */
  net: number;
  categories: readonly { id: string; name: string; icon: string }[];
  onEdit: () => void;
  onRemove: () => void;
  busy?: boolean;
}

const actionClass =
  'text-xs text-muted-foreground underline underline-offset-4 decoration-border transition-colors hover:text-foreground disabled:pointer-events-none';

export function SplitCard({ parts, amount, net, categories, onEdit, onRemove, busy }: SplitCardProps) {
  const { lines, storedTotal, outOfStep } = splitBreakdown(parts, amount, net);
  const byId = new Map(categories.map((c) => [c.id, c]));
  const refunded = Math.round((amount - net) * 100) / 100;
  const hasEstimate = lines.some((line) => !line.entered);

  return (
    <div className="glass-card p-5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-semibold text-foreground">Category</span>
        <span className="font-mono text-2xs uppercase tracking-wide text-muted-foreground">
          Split in {lines.length} parts
        </span>
      </div>

      <ul className="mt-3">
        {lines.map((line, i) => {
          const category = line.categoryId ? byId.get(line.categoryId) : undefined;
          return (
            <li key={i} className="flex items-start justify-between gap-3 border-t border-border/50 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm text-foreground">{line.label}</p>
                <Link
                  to={category ? `/transactions?category=${category.id}` : '/transactions?uncat=1'}
                  className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                >
                  {category ? (
                    <>
                      <span>{category.icon}</span>
                      {category.name}
                    </>
                  ) : (
                    'No category'
                  )}
                </Link>
              </div>
              <div className="shrink-0 text-right">
                <p className="amount text-sm text-foreground">
                  {!line.entered && (
                    <span title="Worked out by the app, not an amount you entered" className="mr-1 text-muted-foreground">
                      ≈
                    </span>
                  )}
                  {formatINR(line.stored, true)}
                </p>
                {line.counted !== line.stored && (
                  <p className="font-mono text-[10px] text-muted-foreground">counts {formatINR(line.counted, true)}</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {(outOfStep || refunded > 0 || hasEstimate) && (
        <div className="space-y-1 border-t border-border/50 py-2.5 text-xs text-muted-foreground">
          {outOfStep && (
            <p>
              The parts add up to <span className="amount">{formatINR(storedTotal, true)}</span> and the transaction is{' '}
              <span className="amount">{formatINR(amount, true)}</span>. Each part is scaled to fit until you edit the
              split.
            </p>
          )}
          {!outOfStep && refunded > 0 && (
            <p>
              <span className="amount">{formatINR(refunded, true)}</span> was refunded, so every part counts for less.
            </p>
          )}
          {hasEstimate && <p>≈ is a share the app worked out, not an amount you entered.</p>}
        </div>
      )}

      <div className="flex gap-5 border-t border-border/50 pt-3">
        <button type="button" onClick={onEdit} disabled={busy} className={actionClass}>
          Edit split
        </button>
        <button type="button" onClick={onRemove} disabled={busy} className={actionClass}>
          Remove split
        </button>
      </div>
    </div>
  );
}
