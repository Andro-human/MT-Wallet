import { format, startOfMonth, subMonths } from 'date-fns';
import type { Transaction, TransactionWithCategory } from '@/types/database';
import { FOLD_DONUT, foldTail, assignColors } from './categoryColors';
import { categoryShares, UNCATEGORIZED, type PartsByTxn } from './splitMath';

type AnyTxn = Pick<
  Transaction,
  'id' | 'amount' | 'is_expense' | 'is_income' | 'category_id' | 'cashback_month'
> & { direction?: string | null };

export type RefundTotalsMap = Record<string, number>;
export type RefundAllocationsMap = Record<string, number>;
export type DuplicateExcludeSet = Set<string>;

// Clamped at 0: over-allocated refunds never render as negative.
export function netAmount(txn: AnyTxn, refundTotals: RefundTotalsMap): number {
  const refund = refundTotals[txn.id] ?? 0;
  return Math.max(Number(txn.amount) - refund, 0);
}

export function isCountable(
  txn: AnyTxn,
  duplicateExcludeIds: DuplicateExcludeSet,
): boolean {
  return !duplicateExcludeIds.has(txn.id);
}

export type TransactionBucket = 'duplicate' | 'non-counted' | 'refunded' | 'cashback' | 'real';

// Precedence matters: a confirmed duplicate also has is_expense=false, so 'duplicate'
// must be checked before 'non-counted' or the duplicate filter appears broken.
export function classifyTransaction(
  txn: AnyTxn & { direction?: string | null },
  opts: {
    duplicateExcludeIds: DuplicateExcludeSet;
    refundTotals: RefundTotalsMap;
    refundAllocations: RefundAllocationsMap;
  },
): TransactionBucket {
  if (opts.duplicateExcludeIds.has(txn.id)) return 'duplicate';
  // Its own bucket so the list keeps showing it: it lowers a month's total but
  // is neither a day's spending nor income, so every 'real' gate skips it.
  if (txn.direction === 'credit' && txn.cashback_month) return 'cashback';
  const isDebit = txn.direction !== 'credit';
  const counted = isDebit ? txn.is_expense : txn.is_income;
  if (!counted) return 'non-counted';
  const net = isDebit
    ? netAmount(txn, opts.refundTotals)
    : creditNet(txn, opts.refundAllocations);
  if (net <= 0) return 'refunded';
  return 'real';
}

/** Flags for a transaction coming back from being a duplicate. Marking one
 *  zeroes both flags without recording them, so direction is all that is left
 *  to go on. Exactly one is set: with both, any reader of the flags alone (the
 *  nightly review) counts a credit as income and as spend. A row that was a
 *  transfer before it was marked comes back counted and needs re-flagging. */
export function flagsForDirection(direction: string | null | undefined): {
  is_expense: boolean;
  is_income: boolean;
} {
  const isCredit = direction === 'credit';
  return { is_expense: !isCredit, is_income: isCredit };
}

export function sumSpent(
  txns: AnyTxn[],
  refundTotals: RefundTotalsMap,
  duplicateExcludeIds: DuplicateExcludeSet,
): number {
  let total = 0;
  for (const t of txns) {
    if (!t.is_expense) continue;
    if (!isCountable(t, duplicateExcludeIds)) continue;
    total += netAmount(t, refundTotals);
  }
  return total;
}

// Returns 0 for non-income rows; subtracts the credit's allocated portion.
export function creditNet(
  txn: AnyTxn & { direction?: string | null },
  allocations: RefundAllocationsMap,
): number {
  if (!txn.is_income || txn.cashback_month) return 0;
  const allocated = allocations[txn.id] ?? 0;
  return Math.max(Number(txn.amount) - allocated, 0);
}

export function sumIncome(
  txns: AnyTxn[],
  duplicateExcludeIds: DuplicateExcludeSet,
  allocations: RefundAllocationsMap = {},
): number {
  let total = 0;
  for (const t of txns) {
    if (!t.is_income) continue;
    if (!isCountable(t, duplicateExcludeIds)) continue;
    total += creditNet(t as any, allocations);
  }
  return total;
}

/** A counted expense's net, divided among its categories. One entry unless the
 *  transaction is split. Keyed 'uncategorized' where a share has no category. */
export function expenseShares(
  txn: AnyTxn,
  refundTotals: RefundTotalsMap,
  partsByTxn: PartsByTxn,
): { categoryId: string; amount: number; labels: string[]; estimated: boolean }[] {
  return categoryShares(txn, netAmount(txn, refundTotals), partsByTxn[txn.id]).map((s) => ({
    categoryId: s.category_id || UNCATEGORIZED,
    amount: s.amount,
    labels: s.labels,
    estimated: s.estimated,
  }));
}

export function spentByCategory(
  txns: AnyTxn[],
  refundTotals: RefundTotalsMap,
  duplicateExcludeIds: DuplicateExcludeSet,
  partsByTxn: PartsByTxn,
): Record<string, number> {
  const acc: Record<string, number> = {};
  for (const t of txns) {
    if (!t.is_expense) continue;
    if (!isCountable(t, duplicateExcludeIds)) continue;
    for (const share of expenseShares(t, refundTotals, partsByTxn)) {
      acc[share.categoryId] = (acc[share.categoryId] || 0) + share.amount;
    }
  }
  return acc;
}

export interface CategoryChartSlice {
  name: string;
  value: number;
  color: string;
  icon: string;
  // present only on the folded slice: what the fold swallowed, largest first
  detail?: Array<{ name: string; value: number }>;
}

export function categoryChartData(
  txns: AnyTxn[],
  refundTotals: RefundTotalsMap,
  duplicateExcludeIds: DuplicateExcludeSet,
  categories: Array<{ id: string; name: string; color: string; icon: string }>,
  partsByTxn: PartsByTxn,
  topN: number = FOLD_DONUT,
  /** Chart this category alone, leaving out what the transactions spent elsewhere. */
  only?: string,
): CategoryChartSlice[] {
  const byCat = spentByCategory(txns, refundTotals, duplicateExcludeIds, partsByTxn);
  const catMap = new Map(categories.map((c) => [c.id, c]));

  const sorted = Object.entries(byCat)
    .filter(([catId]) => only === undefined || catId === only)
    .map(([catId, value]) => ({
      catId,
      value,
      name: catMap.get(catId)?.name ?? 'Uncategorized',
      icon: catMap.get(catId)?.icon ?? '📦',
    }))
    .sort((a, b) => b.value - a.value);

  const colors = assignColors(sorted.map((s) => s.catId));
  const ranked: CategoryChartSlice[] = sorted.map(({ catId, value, name, icon }) => ({
    name,
    value,
    icon,
    color: colors.get(catId)!,
  }));

  const folded = foldTail<CategoryChartSlice>(
    ranked,
    topN,
    (name, value, color) => ({ name, value, color, icon: '\u2026' }),
    (slice) => slice.value,
  );

  // attach the tail's contents to the folded slice so the UI can open it up
  if (folded.length < ranked.length) {
    const tail = ranked.slice(topN);
    folded[folded.length - 1] = {
      ...folded[folded.length - 1],
      detail: tail.map(({ name, value }) => ({ name, value })),
    };
  }

  return folded;
}

// Cashback is paid on the statement after the spending that earned it.
export function defaultCashbackMonth(transactedAt: string): string {
  return format(startOfMonth(subMonths(new Date(transactedAt), 1)), 'yyyy-MM-dd');
}

export function sumCashback(
  txns: AnyTxn[],
  duplicateExcludeIds: DuplicateExcludeSet,
): number {
  let total = 0;
  for (const t of txns) {
    if (!t.cashback_month) continue;
    if (!isCountable(t, duplicateExcludeIds)) continue;
    total += Number(t.amount);
  }
  return total;
}

// Keyed 'yyyy-MM' by the month each cashback lowers, not the month it arrived.
export function cashbackByMonth(
  txns: AnyTxn[],
  duplicateExcludeIds: DuplicateExcludeSet,
): Map<string, number> {
  const byMonth = new Map<string, number>();
  for (const t of txns) {
    if (!t.cashback_month) continue;
    if (!isCountable(t, duplicateExcludeIds)) continue;
    const key = t.cashback_month.slice(0, 7);
    byMonth.set(key, (byMonth.get(key) ?? 0) + Number(t.amount));
  }
  return byMonth;
}

// Clamped at 0: a cashback larger than the month's spending is not negative spend.
export function netOfCashback(spent: number, cashback: number): number {
  return Math.max(spent - cashback, 0);
}

export function filterOutDuplicates<T extends { id: string }>(
  txns: T[],
  duplicateExcludeIds: DuplicateExcludeSet,
): T[] {
  if (duplicateExcludeIds.size === 0) return txns;
  return txns.filter((t) => !duplicateExcludeIds.has(t.id));
}

// Guards against Infinity% when prior period was zero.
export function percentChange(current: number, previous: number): number {
  if (previous <= 0) return 0;
  return ((current - previous) / previous) * 100;
}

export function refundFor(txnId: string, refundTotals: RefundTotalsMap): number {
  return refundTotals[txnId] ?? 0;
}

export type { AnyTxn };
export type CountableTxn = TransactionWithCategory;
