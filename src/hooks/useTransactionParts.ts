import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';
import { EMPTY_PARTS, groupParts, type PartsByTxn, type TransactionPart } from '@/lib/splitMath';

export { EMPTY_PARTS };

export function transactionPartsQueryKey(userId: string | undefined) {
  return ['transaction-parts', userId] as const;
}

const PAGE_SIZE = 1000;

async function fetchParts(userId: string): Promise<PartsByTxn> {
  const rows: TransactionPart[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await (supabase as any)
      .from('transaction_parts')
      .select('id, transaction_id, position, label, category_id, amount, amount_entered, created_at')
      .eq('user_id', userId)
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as TransactionPart[]));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return groupParts(rows);
}

/** Every split transaction's parts, keyed by transaction id. */
export function useTransactionParts() {
  const { user } = useAuth();

  return useQuery({
    queryKey: transactionPartsQueryKey(user?.id),
    queryFn: () => fetchParts(user!.id),
    enabled: !!user,
    staleTime: 30_000,
    initialData: !user ? EMPTY_PARTS : undefined,
  });
}
