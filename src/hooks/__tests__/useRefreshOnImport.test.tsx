import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { useRefreshOnImport } from '../useBrokerMail';

type Row = { id: string; updated_at: string } | null | undefined;

function setup(initial: Row) {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const hook = renderHook(({ row }: { row: Row }) => useRefreshOnImport(row), { wrapper, initialProps: { row: initial } });
  return { hook, invalidate };
}

describe('useRefreshOnImport', () => {
  it('reloads the holdings when a newly imported email appears, not on first load', () => {
    const { hook, invalidate } = setup(undefined);
    hook.rerender({ row: { id: 'a', updated_at: '2026-12-03T01:00:00Z' } });
    expect(invalidate).not.toHaveBeenCalled();
    hook.rerender({ row: { id: 'a', updated_at: '2026-12-03T01:00:00Z' } });
    expect(invalidate).not.toHaveBeenCalled();
    hook.rerender({ row: { id: 'b', updated_at: '2026-12-03T02:00:00Z' } });
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['investments'] });
  });

  it('counts the first import ever as new', () => {
    const { hook, invalidate } = setup(null);
    hook.rerender({ row: { id: 'a', updated_at: '2026-12-03T01:00:00Z' } });
    expect(invalidate).toHaveBeenCalledTimes(1);
  });
});
