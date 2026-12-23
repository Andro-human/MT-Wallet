import { useMemo } from 'react';
import { useCategories } from './useCategories';
import { EMPTY_PARTS, useTransactionParts } from './useTransactionParts';
import { makeSplitFor } from '@/lib/splitDisplay';

/** Resolves how a row draws its category when the transaction is split. */
export function useSplitFor() {
  const { data: partsByTxn = EMPTY_PARTS } = useTransactionParts();
  const { data: categories = [] } = useCategories();
  return useMemo(() => makeSplitFor(partsByTxn, categories), [partsByTxn, categories]);
}
