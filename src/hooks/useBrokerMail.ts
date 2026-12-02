import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';
import { useProfile } from './useProfile';

const KEY = 'broker-mail';
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL;
// broker_email_queue is newer than the generated Supabase types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export interface BrokerMailRow {
  id: string;
  kind: string | null;
  status: 'pending' | 'processing' | 'imported' | 'skipped' | 'waiting' | 'failed';
  code: string | null;
  internal_date: string;
  updated_at: string;
  payload: { name?: string; kind?: string; order?: { side?: string; amount?: string }; dividend?: { amount?: string } };
}

export interface BrokerMailView {
  /** The last time the backend listed the label without error. */
  lastSweep: string | null;
  sweepError: string | null;
  /** The end of the last run, successful or not. */
  lastRunAt: string | null;
  lastProcessed: BrokerMailRow | null;
  attention: BrokerMailRow[];
  pendingCount: number;
  /** Period end of the latest detailed CAS imported, by email or upload. */
  lastCasEnd: string | null;
  /** Period end of the latest CDSL statement imported. */
  lastCdslEnd: string | null;
}

const FAST_REFRESH_MS = 5_000;

/** `checking`: a check was just asked for, so refresh quickly until it finishes. */
export function useBrokerMail(checking = false) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [KEY, user?.id],
    enabled: !!user,
    refetchInterval: (query) => (checking || (query.state.data?.pendingCount ?? 0) > 0 ? FAST_REFRESH_MS : false),
    queryFn: async (): Promise<BrokerMailView> => {
      const columns = 'id, kind, status, code, internal_date, updated_at, payload';
      const latestImport = (kind: string) =>
        db
          .from('statement_imports')
          .select('period_end')
          .eq('user_id', user!.id)
          .eq('source_kind', kind)
          .order('period_end', { ascending: false })
          .limit(1);
      const [status, processed, attention, pending, cas, cdsl] = await Promise.all([
        db.from('price_source_status').select('last_success_at, last_error_at, last_error').eq('source', 'gmail-broker').maybeSingle(),
        db
          .from('broker_email_queue')
          .select(columns)
          .eq('user_id', user!.id)
          .eq('status', 'imported')
          .order('updated_at', { ascending: false })
          .limit(1),
        db
          .from('broker_email_queue')
          .select(columns)
          .eq('user_id', user!.id)
          .in('status', ['waiting', 'failed'])
          .order('internal_date', { ascending: true })
          .limit(50),
        db
          .from('broker_email_queue')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', user!.id)
          .in('status', ['pending', 'processing']),
        latestImport('cas_detailed'),
        latestImport('cdsl_cas'),
      ]);
      for (const r of [status, processed, attention, pending, cas, cdsl]) if (r.error) throw r.error;
      const s = status.data;
      const errorIsNewer = s?.last_error_at && (!s.last_success_at || s.last_error_at > s.last_success_at);
      return {
        lastSweep: s?.last_success_at ?? null,
        sweepError: errorIsNewer ? s.last_error : null,
        lastRunAt: errorIsNewer ? s.last_error_at : (s?.last_success_at ?? null),
        lastProcessed: processed.data?.[0] ?? null,
        attention: attention.data ?? [],
        pendingCount: pending.count ?? 0,
        lastCasEnd: cas.data?.[0]?.period_end ?? null,
        lastCdslEnd: cdsl.data?.[0]?.period_end ?? null,
      };
    },
  });
}

interface BackendReply {
  ok: boolean;
  code?: string;
  started?: boolean;
  error?: string;
}

async function post(apiKey: string | null | undefined, path: string, body: unknown): Promise<BackendReply> {
  if (!BACKEND_URL) throw new Error('VITE_BACKEND_URL is not configured');
  if (!apiKey) throw new Error('Missing API key. Set one in Settings.');
  const res = await fetch(`${BACKEND_URL}/api/investments/broker-mail/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok && !!json.success, code: json.code, started: json.started, error: json.error };
}

export function usePickBrokerMailStock() {
  const { data: profile } = useProfile();
  const queryClient = useQueryClient();
  return useMutation<void, Error, { queueId: string; identityKey: string }>({
    mutationFn: async ({ queueId, identityKey }) => {
      const reply = await post(profile?.api_key, 'identity', { queue_id: queueId, identity_key: identityKey });
      if (!reply.ok) throw new Error(reply.error ?? 'Could not save that.');
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Asks the backend to read Gmail now. A check already running counts as started. */
export function useCheckBrokerMailNow() {
  const { data: profile } = useProfile();
  const queryClient = useQueryClient();
  return useMutation<void, Error, void>({
    mutationFn: async () => {
      const reply = await post(profile?.api_key, 'run', {});
      if (!reply.ok && reply.code !== 'busy') throw new Error(reply.error ?? 'Could not start a check.');
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Sets one failed email back to pending and starts a check. */
export function useRetryBrokerMail() {
  const { data: profile } = useProfile();
  const queryClient = useQueryClient();
  return useMutation<void, Error, { queueId: string }>({
    mutationFn: async ({ queueId }) => {
      const reply = await post(profile?.api_key, 'retry', { queue_id: queueId });
      if (!reply.ok) throw new Error(reply.error ?? 'Could not retry that email.');
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

/** Imports one emailed statement that the PAN did not open. gcTime 0: the variables hold the password. */
export function useStatementPassword() {
  const { data: profile } = useProfile();
  const queryClient = useQueryClient();
  return useMutation<void, Error, { queueId: string; password: string }>({
    gcTime: 0,
    mutationFn: async ({ queueId, password }) => {
      const reply = await post(profile?.api_key, 'statement-password', { queue_id: queueId, password });
      if (!reply.ok) throw new Error(reply.error ?? 'Could not import that statement.');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [KEY] });
      queryClient.invalidateQueries({ queryKey: ['investments'] });
    },
  });
}

/**
 * Imports run in the background after a check, retry or pick, so the holdings
 * reload when a newly imported email shows up rather than on the next refocus.
 */
export function useRefreshOnImport(lastProcessed: Pick<BrokerMailRow, 'id' | 'updated_at'> | null | undefined) {
  const queryClient = useQueryClient();
  const seen = useRef<string | null | undefined>(undefined);
  const key = lastProcessed === undefined ? undefined : lastProcessed ? `${lastProcessed.id}@${lastProcessed.updated_at}` : null;
  useEffect(() => {
    if (key === undefined) return;
    if (seen.current !== undefined && seen.current !== key) queryClient.invalidateQueries({ queryKey: ['investments'] });
    seen.current = key;
  }, [key, queryClient]);
}
