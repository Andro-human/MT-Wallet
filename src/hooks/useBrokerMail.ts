import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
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
  lastProcessed: BrokerMailRow | null;
  attention: BrokerMailRow[];
  pendingCount: number;
}

export function useBrokerMail() {
  const { user } = useAuth();
  return useQuery({
    queryKey: [KEY, user?.id],
    enabled: !!user,
    queryFn: async (): Promise<BrokerMailView> => {
      const columns = 'id, kind, status, code, internal_date, updated_at, payload';
      const [status, processed, attention, pending] = await Promise.all([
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
      ]);
      for (const r of [status, processed, attention, pending]) if (r.error) throw r.error;
      const s = status.data;
      const errorIsNewer = s?.last_error_at && (!s.last_success_at || s.last_error_at > s.last_success_at);
      return {
        lastSweep: s?.last_success_at ?? null,
        sweepError: errorIsNewer ? s.last_error : null,
        lastProcessed: processed.data?.[0] ?? null,
        attention: attention.data ?? [],
        pendingCount: pending.count ?? 0,
      };
    },
  });
}

export function usePickBrokerMailStock() {
  const { data: profile } = useProfile();
  const queryClient = useQueryClient();
  return useMutation<void, Error, { queueId: string; identityKey: string }>({
    mutationFn: async ({ queueId, identityKey }) => {
      if (!BACKEND_URL) throw new Error('VITE_BACKEND_URL is not configured');
      if (!profile?.api_key) throw new Error('Missing API key. Set one in Settings.');
      const res = await fetch(`${BACKEND_URL}/api/investments/broker-mail/identity`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': profile.api_key },
        body: JSON.stringify({ queue_id: queueId, identity_key: identityKey }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error ?? 'Could not save that.');
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}
