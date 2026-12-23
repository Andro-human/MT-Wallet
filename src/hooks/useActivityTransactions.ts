import { useMemo } from 'react';
import { useTransactions, type TransactionFilters } from './useTransactions';
import { EMPTY_PARTS, useTransactionParts } from './useTransactionParts';
import { belongsIn, splitIdsIn, viewCategory } from '@/lib/categoryView';
import type { TransactionWithCategory } from '@/types/database';

const NO_ROWS: TransactionWithCategory[] = [];

/** The Activity list. Under a category or the uncategorised filter a split
 *  transaction is listed by its parts, so the list is not fetched until the
 *  parts are known: a list cached without them would be missing rows. */
export function useActivityTransactions(filters: Omit<TransactionFilters, 'splitIds'>) {
  const partsQuery = useTransactionParts();
  const partsByTxn = partsQuery.data ?? EMPTY_PARTS;
  const categoryKey = viewCategory(filters.categoryId, filters.uncategorized);
  const waitingForParts = !!categoryKey && partsQuery.isLoading;

  const splitIds = useMemo(
    () => (categoryKey ? splitIdsIn(partsByTxn, categoryKey) : []),
    [partsByTxn, categoryKey],
  );

  const query = useTransactions(
    { ...filters, splitIds: splitIds.length > 0 ? splitIds : undefined },
    { enabled: !waitingForParts },
  );

  const fetched = query.data ?? NO_ROWS;
  const transactions = useMemo(
    () => (categoryKey ? fetched.filter((t) => belongsIn(t, partsByTxn, categoryKey)) : fetched),
    [fetched, partsByTxn, categoryKey],
  );

  return {
    transactions,
    categoryKey,
    isLoading: query.isLoading || waitingForParts,
  };
}
