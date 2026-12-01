import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';
import { useBankAccounts, type BankAccountInfo } from './useBankAccounts';
import { useFinanceContext } from './useFinanceData';
import { cardDues, istMonthStart, type CardDue, type CardTxn } from '@/lib/cardDues';

const PAGE_SIZE = 1000;

async function fetchMonthTxns(userId: string, from: string): Promise<CardTxn[]> {
  const all: CardTxn[] = [];
  for (let start = 0; ; start += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('transactions')
      .select('id, amount, is_expense, is_income, category_id, cashback_month, direction, bank_name, account_last4')
      .eq('user_id', userId)
      .gte('transacted_at', from)
      .order('transacted_at', { ascending: true })
      .order('id', { ascending: true })
      .range(start, start + PAGE_SIZE - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    all.push(...(data as unknown as CardTxn[]));
    if (data.length < PAGE_SIZE) break;
  }
  return all;
}

/** Cards marked on the Bank Accounts page, each with this IST month's counted spend. */
export function useCardDues(): {
  cards: CardDue<BankAccountInfo>[];
  total: number;
  monthStart: string;
  isLoading: boolean;
} {
  const { user } = useAuth();
  const { data: accounts = [], isLoading: accountsLoading } = useBankAccounts();
  const ctx = useFinanceContext();
  const monthStart = istMonthStart();
  const cards = useMemo(() => accounts.filter((a) => a.isCard), [accounts]);

  const txns = useQuery({
    queryKey: ['card-dues', user?.id, monthStart],
    queryFn: () => fetchMonthTxns(user!.id, monthStart),
    enabled: !!user && cards.length > 0,
  });

  return useMemo(() => {
    const isLoading = accountsLoading || (cards.length > 0 && (txns.isLoading || !ctx.isReady));
    if (isLoading || cards.length === 0) return { cards: [], total: 0, monthStart, isLoading };
    return { ...cardDues(cards, txns.data ?? [], ctx), monthStart, isLoading };
  }, [accountsLoading, cards, txns.isLoading, txns.data, ctx, monthStart]);
}
