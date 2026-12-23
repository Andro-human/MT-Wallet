import { activeParts, isSplit, shareIn, UNCATEGORIZED, type PartsByTxn } from './splitMath';
import { netAmount, type AnyTxn, type RefundTotalsMap } from './transactionMath';

/** The category an Activity view is filtered to, `UNCATEGORIZED` for the
 *  uncategorised view, null when it is not filtered by category. */
export function viewCategory(categoryId: string | undefined, uncategorized: boolean | undefined): string | null {
  if (categoryId) return categoryId;
  return uncategorized ? UNCATEGORIZED : null;
}

const wanted = (categoryKey: string) => (categoryKey === UNCATEGORIZED ? null : categoryKey);

/** The transactions with a part in the category, sorted so the list is the same
 *  query key however the parts arrived. */
export function splitIdsIn(partsByTxn: PartsByTxn, categoryKey: string): string[] {
  const category = wanted(categoryKey);
  return Object.keys(partsByTxn)
    .filter((id) => {
      const parts = partsByTxn[id];
      return parts.length >= 2 && parts.some((p) => (p.category_id ?? null) === category);
    })
    .sort();
}

/** Whether the category's view lists the transaction: by its parts when it has
 *  them, and only then by its own category. */
export function belongsIn(
  txn: { id: string; category_id?: string | null; direction?: string | null },
  partsByTxn: PartsByTxn,
  categoryKey: string,
): boolean {
  const category = wanted(categoryKey);
  const parts = activeParts(txn, partsByTxn[txn.id]);
  if (!parts) return (txn.category_id ?? null) === category;
  return parts.some((p) => (p.category_id ?? null) === category);
}

export interface ViewShare {
  /** What the transaction counts for in the category. */
  amount: number;
  /** The whole it is a share of: the transaction after refunds. */
  of: number;
}

/** A transaction's share in the category being viewed. Null when the view is
 *  not a category's, or the whole transaction counts there. */
export function makeShareFor(
  categoryKey: string | null,
  partsByTxn: PartsByTxn,
  refundTotals: RefundTotalsMap,
) {
  return (txn: AnyTxn): ViewShare | null => {
    if (!categoryKey || !isSplit(txn, partsByTxn)) return null;
    const net = netAmount(txn, refundTotals);
    if (net <= 0) return null;
    return { amount: shareIn(txn, net, partsByTxn, categoryKey)?.amount ?? 0, of: net };
  };
}
