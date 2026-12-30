import { useMemo } from 'react';
import { useTransactions } from './useTransactions';
import { useFinanceContext } from './useFinanceData';
import { computeEntityTotals, type EntityTotals } from '@/lib/entityTotals';

export type { EntityTotal, EntityTotals } from '@/lib/entityTotals';

/** Lifetime counted totals per category and per group.
 *
 *  Replaces useCategoryTransactionCounts and useTransactionCountsByGroup, both
 *  of which issued an unbounded .select() and so silently counted only the first
 *  1000 of 1747 rows (Food & Dining read 213 against a true 372). Neither
 *  applied the counting rule either, so duplicates, is_expense=false rows and
 *  fully-refunded transactions were all included.
 */
export function useEntityTotals(): EntityTotals {
  const { data: txns = [], isLoading: txnsLoading } = useTransactions();
  const { refundTotals, refundAllocations, duplicateExcludeIds, partsByTxn, isReady } = useFinanceContext();

  return useMemo(() => {
    const isLoading = txnsLoading || !isReady;
    if (isLoading) {
      return {
        byCategory: {},
        byGroup: {},
        byRawAccount: {},
        maxCategorySpent: 0,
        maxGroupSpent: 0,
        isLoading,
      };
    }
    return {
      ...computeEntityTotals(txns, { refundTotals, refundAllocations, duplicateExcludeIds, partsByTxn }),
      isLoading,
    };
  }, [txns, txnsLoading, isReady, refundTotals, refundAllocations, duplicateExcludeIds, partsByTxn]);
}
