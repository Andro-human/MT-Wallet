import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';
import { searchTextParam, type SyncSearch } from '@/lib/syncSearch';

export interface SyncRunMessage {
  id: number;
  sender: string;
  body: string;
  timestamp: string | null;
  /** Email subject. Present for email-source messages, absent for SMS. */
  subject?: string;
}

export interface SyncRunDetail {
  sms_id: number;
  status: 'inserted' | 'skipped' | 'error';
  ai_model?: string;
  reason?: string;
  transaction?: {
    /** As parsed, in `currency`; rupees when `currency` is absent. */
    amount: number;
    currency?: string;
    /** The rupee amount stored on the transaction, when the message was not in rupees. */
    amount_inr?: number;
    direction: 'credit' | 'debit';
    merchant: string | null;
    category: string | null;
  };
}

// `reasoning` = Gemini thinking tokens, billed at the output rate.
// Absent on rows written before reasoning-token logging shipped (Jul 2026).
export type SyncRunUsage = Record<string, { input: number; output: number; reasoning?: number }>;

export interface SyncRun {
  id: string;
  user_id: string;
  started_at: string;
  completed_at: string | null;
  duration_ms: number | null;
  status: 'success' | 'partial' | 'failed' | 'no_messages';
  total_messages: number;
  inserted: number;
  skipped: number;
  errors: number;
  messages: SyncRunMessage[] | null;
  details: SyncRunDetail[] | null;
  error_message: string | null;
  source: string;
  rowid_range: { from: number; to: number } | null;
  usage: SyncRunUsage | null;
  created_at: string;
}

export type SyncRunSort = 'newest' | 'oldest' | 'longest' | 'messages';

export const SYNC_RUN_SORTS: { value: SyncRunSort; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'longest', label: 'Longest run' },
  { value: 'messages', label: 'Most messages' },
];

/** A row of the run list. The heavy `messages` and `details` arrays stay on the
 *  server; a text search returns only the message that matched. */
export type SyncRunListItem = Omit<SyncRun, 'user_id' | 'messages' | 'details' | 'usage'> & {
  match_sms_id: number | null;
  match_sender: string | null;
  match_snippet: string | null;
};

const PAGE_SIZE = 50;

export function useSyncRuns(search: SyncSearch, sort: SyncRunSort) {
  const { user } = useAuth();
  const text = searchTextParam(search);
  const from = search.from?.toISOString() ?? null;
  const to = search.to?.toISOString() ?? null;

  return useInfiniteQuery({
    queryKey: ['sync-runs', user?.id, text, from, to, search.weekday, sort],
    queryFn: async ({ pageParam = 0 }) => {
      const { data, error } = await (supabase as any).rpc('search_sync_runs', {
        p_text: text,
        p_from: from,
        p_to: to,
        p_weekday: search.weekday,
        p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        p_sort: sort,
        p_limit: PAGE_SIZE,
        p_offset: pageParam * PAGE_SIZE,
      });

      if (error) throw error;

      const runs = (data?.runs ?? []) as SyncRunListItem[];
      return {
        runs,
        total: Number(data?.total ?? 0),
        nextCursor: runs.length === PAGE_SIZE ? pageParam + 1 : undefined,
      };
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    initialPageParam: 0,
    enabled: !!user,
    placeholderData: keepPreviousData,
  });
}

/** The run that holds a message, by the id a transaction keeps as `sms_id`. */
export function useSyncRunForMessage(smsId: number | null | undefined) {
  const { user } = useAuth();

  return useQuery({
    queryKey: ['sync-run-for-message', user?.id, smsId],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc('sync_run_for_message', { p_sms_id: smsId });
      if (error) throw error;
      return (data as string | null) ?? null;
    },
    enabled: !!user && smsId != null,
    staleTime: Infinity,
  });
}

/** Transaction id per message id, for the messages of one run that became transactions. */
export function useSyncRunTransactions(runId: string | undefined, smsIds: number[]) {
  const { user } = useAuth();

  return useQuery({
    queryKey: ['sync-run', runId, 'transactions', smsIds],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('transactions')
        .select('id, sms_id')
        .eq('user_id', user!.id)
        .in('sms_id', smsIds);
      if (error) throw error;
      const rows = (data ?? []) as { id: string; sms_id: number | string }[];
      return new Map<number, string>(rows.map((t) => [Number(t.sms_id), t.id]));
    },
    enabled: !!user && !!runId && smsIds.length > 0,
  });
}

export function useSyncRun(id: string | undefined) {
  const { user } = useAuth();

  return useQuery({
    queryKey: ['sync-run', id],
    queryFn: async () => {
      if (!id) throw new Error('No run ID');

      const { data, error } = await (supabase as any)
        .from('sync_runs')
        .select('*')
        .eq('id', id)
        .single();

      if (error) throw error;
      return data as SyncRun;
    },
    enabled: !!user && !!id,
  });
}
