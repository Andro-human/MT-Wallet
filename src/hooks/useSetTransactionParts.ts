import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { PartPayload } from '@/lib/splitEditor';

/** Replaces a transaction's parts in one call. An empty list removes the split.
 *  The database function is the only writer: it checks the parts add up to the
 *  transaction and moves the transaction's own category to the largest one. */
export function useSetTransactionParts() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ transactionId, parts }: { transactionId: string; parts: PartPayload[] }) => {
      const { error } = await (supabase as any).rpc('set_transaction_parts', {
        p_transaction_id: transactionId,
        p_parts: parts,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['month-summary'] });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['transaction-parts'] }),
        queryClient.invalidateQueries({ queryKey: ['transaction'] }),
      ]);
    },
  });
}
