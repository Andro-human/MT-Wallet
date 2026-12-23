import {
  activeParts,
  apportion,
  dominantCategoryId,
  toPaise,
  type PartsByTxn,
  type SplitPart,
  type Splittable,
} from '@/lib/splitMath';

export interface SplitDisplay<C> {
  /** The category holding the most of the transaction. Null when that share has none. */
  category: C | null;
  /** How many other categories it is divided among. */
  more: number;
}

/** How a transaction with parts is drawn. Null when it has none, and the caller
 *  draws the transaction's own category. */
export function makeSplitFor<C extends { id: string }>(partsByTxn: PartsByTxn, categories: readonly C[]) {
  const byId = new Map(categories.map((c) => [c.id, c]));
  return (txn: Splittable & { id: string }): SplitDisplay<C> | null => {
    const parts = activeParts(txn, partsByTxn[txn.id]);
    if (!parts) return null;
    const dominant = dominantCategoryId(txn, parts);
    return {
      category: dominant ? byId.get(dominant) ?? null : null,
      more: new Set(parts.map((p) => p.category_id ?? '')).size - 1,
    };
  };
}

export type RowSplit = SplitDisplay<{ id: string; icon: string; name?: string }>;

export interface PartLine {
  label: string;
  categoryId: string | null;
  /** What was saved for the part. */
  stored: number;
  /** What it counts for: less than stored after a refund, and scaled when the
   *  transaction's amount no longer matches what the parts add up to. */
  counted: number;
  entered: boolean;
}

export interface SplitBreakdown {
  lines: PartLine[];
  storedTotal: number;
  /** The parts no longer add up to the transaction's own amount. */
  outOfStep: boolean;
}

/** The parts of a split as the transaction page lists them. `net` is the
 *  transaction after refunds, `amount` what the bank charged. */
export function splitBreakdown(parts: SplitPart[], amount: number, net: number): SplitBreakdown {
  const ordered = [...parts].sort((a, b) => a.position - b.position);
  const weights = ordered.map((p) => toPaise(p.amount));
  const storedPaise = weights.reduce((sum, w) => sum + w, 0);
  const netPaise = Math.max(toPaise(net), 0);
  const counted = storedPaise > 0 ? apportion(netPaise, weights) : weights;
  return {
    lines: ordered.map((p, i) => ({
      label: p.label,
      categoryId: p.category_id,
      stored: weights[i] / 100,
      counted: counted[i] / 100,
      entered: p.amount_entered,
    })),
    storedTotal: storedPaise / 100,
    outOfStep: storedPaise !== toPaise(amount),
  };
}
