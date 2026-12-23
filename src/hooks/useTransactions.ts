import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';
import { TransactionWithCategory, Transaction, BankAccountAlias } from '@/types/database';
import { escapePostgRESTValue } from '@/lib/escapePostgREST';

// Substring match for numeric searches: "899" finds 899.13, 1899, 8990.
// PostgREST can't pattern-match a numeric column, so this runs client-side.
function matchesNumericSearch(txn: TransactionWithCategory, term: string): boolean {
  const q = term.replace(/[,\s]/g, '');
  // Keep the decimal point so "900" doesn't match 899.00 and "899" doesn't match 89.90.
  if (q && String(txn.amount).includes(q)) return true;
  const lower = term.toLowerCase();
  return (
    (txn.merchant?.toLowerCase().includes(lower) ?? false) ||
    (txn.notes?.toLowerCase().includes(lower) ?? false)
  );
}

export interface TransactionFilters {
  startDate?: Date;
  endDate?: Date;
  categoryId?: string;
  direction?: 'credit' | 'debit';
  search?: string;
  limit?: number;
  groupId?: string;
  ungrouped?: boolean;
  uncategorized?: boolean;
  bankName?: string;
  accountLast4?: string;
  /** With a category or uncategorised filter: transactions to list whatever
   *  their own category says, because one of their parts is in that category.
   *  Every other filter still applies to them. */
  splitIds?: string[];
}

// A request line holds about 200 ids before the gateway refuses it.
const IDS_PER_REQUEST = 100;
const PAGE_SIZE = 1000;

const newestFirst = (a: TransactionWithCategory, b: TransactionWithCategory) => {
  const at = new Date(b.transacted_at).getTime() - new Date(a.transacted_at).getTime();
  if (at !== 0) return at;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
};

export function useTransactions(filters?: TransactionFilters, options?: { enabled?: boolean }) {
  const { user } = useAuth();

  return useQuery({
    queryKey: ['transactions', filters, user?.id],
    queryFn: async () => {
      if (!user) return [];

      const isBankFiltered = !!(filters?.bankName || filters?.accountLast4);

      // If filtering by bank account, fetch aliases so we include aliased source accounts too
      let aliases: BankAccountAlias[] = [];
      if (isBankFiltered) {
        const { data: aliasData } = await supabase
          .from('bank_account_aliases')
          .select('*')
          .eq('user_id', user.id)
          .eq('target_bank_name', filters?.bankName ?? '')
          .eq('target_account_last4', filters?.accountLast4 ?? '');
        aliases = (aliasData ?? []) as BankAccountAlias[];
      }

      const rawSearch = filters?.search?.trim();
      const isNumericSearch =
        !!rawSearch && /^[\d,.\s]+$/.test(rawSearch) && /\d/.test(rawSearch);

      const filtersByCategory = !!filters?.categoryId || !!filters?.uncategorized;

      // `ownCategory` false leaves the category filter off, for rows chosen by id.
      const build = (ownCategory: boolean) => {
        let query = supabase
          .from('transactions')
          .select(`
            *,
            categories (*)
          `)
          .eq('user_id', user.id)
          .order('transacted_at', { ascending: false })
          // Tiebreaker so pagination is stable when multiple rows share transacted_at.
          .order('id', { ascending: false });

        if (filters?.startDate) {
          query = query.gte('transacted_at', filters.startDate.toISOString());
        }
        if (filters?.endDate) {
          query = query.lte('transacted_at', filters.endDate.toISOString());
        }
        if (ownCategory && filters?.categoryId) {
          query = query.eq('category_id', filters.categoryId);
        }
        if (filters?.direction) {
          query = query.eq('direction', filters.direction);
        }
        if (rawSearch && !isNumericSearch) {
          const escaped = escapePostgRESTValue(rawSearch);
          query = query.or(`merchant.ilike.%${escaped}%,notes.ilike.%${escaped}%`);
        }
        // Numeric terms are matched client-side (see matchesNumericSearch) after fetch.
        if (filters?.groupId) {
          query = query.eq('group_id', filters.groupId);
        }
        if (filters?.ungrouped) {
          query = query.is('group_id', null);
        }
        if (ownCategory && filters?.uncategorized) {
          query = query.is('category_id', null);
        }

        // Bank account filter — alias-aware
        if (isBankFiltered) {
          // Build an OR condition that matches the target account + all aliased source accounts
          const bankName = filters?.bankName ?? '';
          const accountLast4 = filters?.accountLast4 ?? '';

          const conditions: string[] = [];

          // Target account itself
          const targetParts: string[] = [];
          if (bankName) targetParts.push(`bank_name.eq.${escapePostgRESTValue(bankName)}`);
          if (accountLast4) targetParts.push(`account_last4.eq.${escapePostgRESTValue(accountLast4)}`);
          if (targetParts.length > 0) {
            conditions.push(`and(${targetParts.join(',')})`);
          }

          // Aliased source accounts
          for (const alias of aliases) {
            const parts: string[] = [];
            if (alias.source_bank_name) {
              parts.push(`bank_name.eq.${escapePostgRESTValue(alias.source_bank_name)}`);
            } else {
              parts.push(`bank_name.is.null`);
            }
            if (alias.source_account_last4) {
              parts.push(`account_last4.eq.${escapePostgRESTValue(alias.source_account_last4)}`);
            } else {
              parts.push(`account_last4.is.null`);
            }
            conditions.push(`and(${parts.join(',')})`);
          }

          if (conditions.length > 0) {
            query = query.or(conditions.join(','));
          }
        }

        return query;
      };

      const rows: TransactionWithCategory[] = [];
      if (filters?.limit) {
        // Caller-bounded result: honor the limit in one shot, no pagination needed.
        const { data, error } = await build(true).limit(filters.limit);
        if (error) throw error;
        rows.push(...(data as TransactionWithCategory[]));
      } else {
        // Otherwise paginate around Supabase's default 1000-row cap. Each .range()
        // call produces a new request reusing the built filter chain. Stop when a
        // page comes back short.
        const query = build(true);
        for (let from = 0; ; from += PAGE_SIZE) {
          const { data, error } = await query.range(from, from + PAGE_SIZE - 1);
          if (error) throw error;
          if (!data || data.length === 0) break;
          rows.push(...(data as TransactionWithCategory[]));
          if (data.length < PAGE_SIZE) break;
        }
      }

      const splitIds = filtersByCategory ? filters?.splitIds ?? [] : [];
      let merged = rows;
      if (splitIds.length > 0) {
        const byId = new Map(rows.map((r) => [r.id, r]));
        for (let from = 0; from < splitIds.length; from += IDS_PER_REQUEST) {
          const { data, error } = await build(false).in('id', splitIds.slice(from, from + IDS_PER_REQUEST));
          if (error) throw error;
          for (const row of (data ?? []) as TransactionWithCategory[]) byId.set(row.id, row);
        }
        merged = [...byId.values()].sort(newestFirst);
        if (filters?.limit) merged = merged.slice(0, filters.limit);
      }

      return isNumericSearch ? merged.filter((r) => matchesNumericSearch(r, rawSearch!)) : merged;
    },
    enabled: !!user && (options?.enabled ?? true),
  });
}

export function useTransaction(id: string) {
  const { user } = useAuth();

  return useQuery({
    queryKey: ['transaction', id],
    queryFn: async () => {
      if (!user) return null;

      const { data, error } = await supabase
        .from('transactions')
        .select(`
          *,
          categories (*)
        `)
        .eq('id', id)
        .eq('user_id', user.id)
        .single();

      if (error) throw error;
      return data as TransactionWithCategory;
    },
    enabled: !!user && !!id,
  });
}

export function useUpdateTransaction() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ 
      id, 
      updates 
    }: { 
      id: string; 
      updates: Partial<Transaction> 
    }) => {
      const { data, error } = await supabase
        .from('transactions')
        .update(updates)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['transaction'] });
      queryClient.invalidateQueries({ queryKey: ['bank-accounts'] });
      queryClient.invalidateQueries({ queryKey: ['merchants-autocomplete'] });
      queryClient.invalidateQueries({ queryKey: ['merchants-raw'] });
      queryClient.invalidateQueries({ queryKey: ['month-summary'] });
    },
  });
}
