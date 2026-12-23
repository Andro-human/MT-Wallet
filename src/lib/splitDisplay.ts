import { activeParts, dominantCategoryId, type PartsByTxn, type Splittable } from '@/lib/splitMath';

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
