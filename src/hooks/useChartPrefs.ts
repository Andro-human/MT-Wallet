import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';
import { useProfile } from './useProfile';
import { readChartDefaults, type ChartDefaults, type ChartPeriod, type ChartView } from '@/lib/chartPeriod';

/** The chart's period and view, starting from the owner's saved default. */
export function useChartPrefs() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { data: profile, isLoading } = useProfile();
  const saved = readChartDefaults((profile as { investment_chart?: unknown } | null | undefined)?.investment_chart);
  const [period, setPeriod] = useState<ChartPeriod>(saved.period);
  const [view, setView] = useState<ChartView>(saved.view);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (isLoading || touched) return;
    setPeriod(saved.period);
    setView(saved.view);
  }, [isLoading, touched, saved.period, saved.view]);

  const save = useMutation({
    mutationFn: async (next: ChartDefaults) => {
      if (!user) throw new Error('Not authenticated');
      // investment_chart is newer than the generated Supabase types.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).from('profiles').update({ investment_chart: next }).eq('user_id', user.id);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['profile'] }),
  });

  return {
    period,
    view,
    setPeriod: (p: ChartPeriod) => {
      setTouched(true);
      setPeriod(p);
    },
    setView: (v: ChartView) => {
      setTouched(true);
      setView(v);
    },
    isDefault: (withView: boolean) => period === saved.period && (!withView || view === saved.view),
    saveDefault: (withView: boolean) => save.mutate({ period, view: withView ? view : saved.view }),
    saving: save.isPending,
    saveError: save.error as Error | null,
  };
}
