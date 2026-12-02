import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';
import { useBankAccounts, type BankAccountInfo } from './useBankAccounts';
import { useFinanceContext } from './useFinanceData';
import { cardDues, cardDuesByMonth, istMonthStart, type CardDue, type CardTxn } from '@/lib/cardDues';

const PAGE_SIZE = 1000;
const NO_ACCOUNTS: BankAccountInfo[] = [];

async function fetchMonthTxns(userId: string, from: string): Promise<CardTxn[]> {
  const all: CardTxn[] = [];
  for (let start = 0; ; start += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('transactions')
      .select('id, amount, is_expense, is_income, category_id, cashback_month, direction, bank_name, account_last4, transacted_at')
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

/** useBankAccounts reads card marks best-effort, so dues check them strictly: a failed read must not look like no cards. */
function useCardMarksReadable() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['card-marks-readable', user?.id],
    queryFn: async () => {
      // bank_account_kinds is newer than the generated Supabase types.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any)
        .from('bank_account_kinds')
        .select('bank_name', { count: 'exact', head: true })
        .eq('user_id', user!.id);
      if (error) throw error;
      return true;
    },
    enabled: !!user,
  });
}

/** Cards marked on the Bank Accounts page, each with this IST month's counted spend. */
export function useCardDues(): {
  cards: CardDue<BankAccountInfo>[];
  total: number;
  monthStart: string;
  isLoading: boolean;
  isError: boolean;
} {
  const { user } = useAuth();
  const bankAccounts = useBankAccounts();
  const accounts = bankAccounts.data ?? NO_ACCOUNTS;
  const accountsLoading = bankAccounts.isLoading;
  const marks = useCardMarksReadable();
  const accountsError = (bankAccounts.isError && !bankAccounts.data) || (marks.isError && !marks.data);
  const ctx = useFinanceContext();
  const monthStart = istMonthStart();
  const cards = useMemo(() => accounts.filter((a) => a.isCard), [accounts]);

  const txns = useQuery({
    queryKey: ['card-dues', user?.id, monthStart],
    queryFn: () => fetchMonthTxns(user!.id, monthStart),
    enabled: !!user && cards.length > 0,
  });

  return useMemo(() => {
    const isError = accountsError || (txns.isError && !txns.data);
    const isLoading = !isError && (accountsLoading || (cards.length > 0 && (txns.isLoading || !ctx.isReady)));
    if (isError || isLoading || cards.length === 0) return { cards: [], total: 0, monthStart, isLoading, isError };
    return { ...cardDues(cards, txns.data ?? [], ctx), monthStart, isLoading, isError };
  }, [accountsError, accountsLoading, cards, txns.isError, txns.isLoading, txns.data, ctx, monthStart]);
}

/** Card dues for every IST month from `fromMonth` (yyyy-MM), loaded only while `enabled`. */
export function useCardDuesHistory(fromMonth: string | null, enabled: boolean): {
  byMonth: Map<string, number> | null;
  hasCards: boolean;
  isLoading: boolean;
  isError: boolean;
} {
  const { user } = useAuth();
  const bankAccounts = useBankAccounts();
  const accounts = bankAccounts.data ?? NO_ACCOUNTS;
  const accountsLoading = bankAccounts.isLoading;
  const marks = useCardMarksReadable();
  const accountsError = (bankAccounts.isError && !bankAccounts.data) || (marks.isError && !marks.data);
  const ctx = useFinanceContext();
  const cards = useMemo(() => accounts.filter((a) => a.isCard), [accounts]);
  const from = fromMonth ? `${fromMonth}-01T00:00:00+05:30` : null;

  const txns = useQuery({
    queryKey: ['card-dues', 'history', user?.id, from],
    queryFn: () => fetchMonthTxns(user!.id, from!),
    enabled: enabled && !!user && !!from && cards.length > 0,
  });

  return useMemo(() => {
    const isError = accountsError || (txns.isError && !txns.data);
    const isLoading = !isError && (accountsLoading || (cards.length > 0 && enabled && (txns.isLoading || !ctx.isReady)));
    if (isError || isLoading) return { byMonth: null, hasCards: cards.length > 0, isLoading, isError };
    if (cards.length === 0) return { byMonth: new Map(), hasCards: false, isLoading, isError };
    return { byMonth: cardDuesByMonth(cards, txns.data ?? [], ctx), hasCards: true, isLoading, isError };
  }, [accountsError, accountsLoading, cards, enabled, txns.isError, txns.isLoading, txns.data, ctx]);
}
