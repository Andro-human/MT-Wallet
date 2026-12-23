import { isSplit, UNCATEGORIZED, type PartsByTxn } from './splitMath';

interface ReviewedTxn {
  id: string;
  group_id?: string | null;
  category_id?: string | null;
  direction?: string | null;
}

interface StoredBreakdown {
  category: string;
  groups: { txn_ids?: string[] }[];
}

/** Stored breakdown keys whose lines were written before a transaction in them
 *  was split, or re-split. The review regroups those on its next run; until
 *  then the stored lines describe the transaction as it was.
 *
 *  A grouped transaction is skipped: its group takes it whole in the review, so
 *  splitting it changes no stored line. */
export function keysSplitSince(
  txns: ReviewedTxn[],
  partsByTxn: PartsByTxn,
  generatedAt: string | null | undefined,
  stored: StoredBreakdown[],
  slugOf: (categoryId: string) => string | undefined,
): Set<string> {
  const stale = new Set<string>();
  const since = generatedAt ? Date.parse(generatedAt) : NaN;
  if (!Number.isFinite(since)) return stale;

  const resplit = new Set<string>();
  for (const t of txns) {
    if (t.group_id || !isSplit(t, partsByTxn)) continue;
    const parts = partsByTxn[t.id];
    const savedAt = Math.max(...parts.map((p) => (p.created_at ? Date.parse(p.created_at) : NaN)));
    if (!(savedAt > since)) continue;
    resplit.add(t.id);
    for (const part of parts) {
      const key = part.category_id ? slugOf(part.category_id) : UNCATEGORIZED;
      if (key) stale.add(key);
    }
  }
  if (resplit.size === 0) return stale;

  // The category the transaction sat in before the split may be none of the
  // ones it is divided among now; the stored lines still name it.
  for (const b of stored) {
    if (b.groups.some((g) => g.txn_ids?.some((id) => resplit.has(id)))) stale.add(b.category);
  }
  return stale;
}
