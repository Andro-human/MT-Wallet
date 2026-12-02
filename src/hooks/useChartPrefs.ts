import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';
import { useProfile } from './useProfile';
import { defaultsToSave, readChartDefaults, type BenchmarkChoice, type ChartPeriod, type ChartView } from '@/lib/chartPeriod';

/** The chart's period, view and benchmark, starting from the owner's saved default. */
export function useChartPrefs() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { data: profile, isLoading } = useProfile();
  const stored = (profile as { investment_chart?: unknown } | null | undefined)?.investment_chart;
  const saved = readChartDefaults(stored);
  const [period, setPeriod] = useState<ChartPeriod>(saved.period);
  const [view, setView] = useState<ChartView>(saved.view);
  const [benchmark, setBenchmark] = useState<BenchmarkChoice>(saved.benchmark);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (isLoading || touched) return;
    setPeriod(saved.period);
    setView(saved.view);
    setBenchmark(saved.benchmark);
  }, [isLoading, touched, saved.period, saved.view, saved.benchmark]);

  const save = useMutation({
    mutationFn: async (next: Record<string, unknown>) => {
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
      save.reset();
      setPeriod(p);
    },
    setView: (v: ChartView) => {
      setTouched(true);
      save.reset();
      setView(v);
    },
    benchmark,
    setBenchmark: (b: BenchmarkChoice) => {
      setTouched(true);
      save.reset();
      setBenchmark(b);
    },
    isDefault: (withView: boolean) =>
      period === saved.period && benchmark === saved.benchmark && (!withView || view === saved.view),
    saveDefault: (withView: boolean) =>
      save.mutate(defaultsToSave(stored, { period, view: withView ? view : saved.view, benchmark })),
    saving: save.isPending,
    saveError: save.error as Error | null,
  };
}
