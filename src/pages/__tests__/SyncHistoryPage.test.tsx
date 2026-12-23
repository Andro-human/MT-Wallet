import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BrowserRouter, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';

import SyncHistoryPage from '../SyncHistoryPage';
import type { SyncSearch } from '@/lib/syncSearch';

const useSyncRunsMock = vi.fn();

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }));
vi.mock('@/components/layout/AppLayout', () => ({
  AppLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/hooks/useSyncRuns', async (original) => ({
  ...(await original<typeof import('@/hooks/useSyncRuns')>()),
  useSyncRuns: (search: SyncSearch, sort: string) => useSyncRunsMock(search, sort),
}));

const run = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  started_at: '2026-12-21T04:30:00Z',
  completed_at: null,
  duration_ms: 800,
  status: 'success',
  total_messages: 1,
  inserted: 1,
  skipped: 0,
  errors: 0,
  error_message: null,
  source: 'ios_shortcut',
  rowid_range: null,
  created_at: '2026-12-21T04:30:00Z',
  match_sms_id: null,
  match_sender: null,
  match_snippet: null,
  ...over,
});

const result = (runs: unknown[], over: Record<string, unknown> = {}) => ({
  data: { pages: [{ runs, total: runs.length }] },
  isLoading: false,
  isError: false,
  isPlaceholderData: false,
  hasNextPage: false,
  isFetchingNextPage: false,
  fetchNextPage: vi.fn(),
  refetch: vi.fn(),
  ...over,
});

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname + search}</output>;
}

const open = (url: string) => {
  window.history.pushState({}, '', url);
  return render(
    <BrowserRouter>
      <SyncHistoryPage />
      <Where />
    </BrowserRouter>,
  );
};

const lastCall = () => useSyncRunsMock.mock.calls.at(-1) as [SyncSearch, string];

describe('SyncHistoryPage', () => {
  beforeEach(() => {
    useSyncRunsMock.mockReset();
    useSyncRunsMock.mockReturnValue(result([run('r1')]));
  });
  afterEach(() => vi.useRealTimers());

  it('loads the plain list newest first, with the daily averages', () => {
    open('/sync');
    const [search, sort] = lastCall();
    expect(search).toMatchObject({ text: null, from: null, weekday: null });
    expect(sort).toBe('newest');
    expect(screen.getByText(/avg \/ day/)).toBeInTheDocument();

    fireEvent.click(screen.getByText(/1 msg/).closest('button')!);
    expect(screen.getByTestId('where').textContent).toBe('/sync/r1');
  });

  it('reads the search and sort from the URL and shows how the search was understood', () => {
    useSyncRunsMock.mockReturnValue(
      result([run('r1', { match_sms_id: 111, match_sender: 'HDFCBK', match_snippet: 'debited to SWIGGY' }), run('r2')]),
    );
    open('/sync?q=swiggy+21+dec+2026&sort=oldest');

    const [search, sort] = lastCall();
    expect(search.text).toBe('swiggy');
    expect(search.from).toEqual(new Date(2026, 11, 21));
    expect(search.to).toEqual(new Date(2026, 11, 22));
    expect(sort).toBe('oldest');

    expect(screen.getByText('Mon, 21 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('“swiggy”')).toBeInTheDocument();
    expect(screen.getByText('2 runs')).toBeInTheDocument();
    expect(screen.queryByText(/avg \/ day/)).toBeNull();
    expect(screen.getByText('HDFCBK')).toBeInTheDocument();
    expect(screen.getByText(/debited to SWIGGY/)).toBeInTheDocument();
  });

  it('shows separate words apart and a quoted phrase as one', () => {
    open('/sync?q=hdfc+zomato');
    expect(lastCall()[0]).toMatchObject({ text: 'hdfc zomato', exact: false });
    expect(screen.getByText('“hdfc”')).toBeInTheDocument();
    expect(screen.getByText('“zomato”')).toBeInTheDocument();
    cleanup();

    open('/sync?q=%22black+friday%22');
    expect(lastCall()[0]).toMatchObject({ text: 'black friday', exact: true, weekday: null });
    expect(screen.getByText('“black friday”')).toBeInTheDocument();
  });

  it('shows the time of day a search was read as', () => {
    open('/sync?q=monday+9pm');
    expect(lastCall()[0]).toMatchObject({ weekday: 1, timeFrom: 21 * 60, timeTo: 22 * 60, text: null });
    expect(screen.getByText('Every Monday')).toBeInTheDocument();
    expect(screen.getByText('9 PM \u2013 10 PM')).toBeInTheDocument();
    expect(screen.getByText('Not a date or time? Put it in "quotes".')).toBeInTheDocument();
    expect(screen.queryByText(/avg \/ day/)).toBeNull();
    cleanup();

    open('/sync?q=swiggy+9pm');
    expect(screen.getByText('Not a time? Put it in "quotes".')).toBeInTheDocument();
  });

  it('searches a word that is also an object property name as text', () => {
    open('/sync?q=constructor');
    expect(lastCall()[0]).toMatchObject({ text: 'constructor', from: null, weekday: null });
    expect(screen.getByText('“constructor”')).toBeInTheDocument();
  });

  it('opens a text match on the message that matched', () => {
    useSyncRunsMock.mockReturnValue(
      result([run('r1', { match_sms_id: 111, match_sender: 'HDFCBK', match_snippet: 'debited to SWIGGY' })]),
    );
    open('/sync?q=swiggy');
    fireEvent.click(screen.getByText('HDFCBK').closest('button')!);
    expect(screen.getByTestId('where').textContent).toBe('/sync/r1?msg=111');
  });

  it('searches after a pause in typing and keeps the search in the URL', () => {
    vi.useFakeTimers();
    open('/sync');
    fireEvent.change(screen.getByLabelText('Search sync runs'), { target: { value: 'monday' } });
    expect(lastCall()[0].weekday).toBeNull();

    act(() => vi.advanceTimersByTime(300));
    expect(lastCall()[0]).toMatchObject({ weekday: 1, text: null });
    expect(screen.getByTestId('where').textContent).toBe('/sync?q=monday');
    expect(screen.getByText('Every Monday')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Clear search'));
    expect(screen.getByTestId('where').textContent).toBe('/sync');
    expect(lastCall()[0].weekday).toBeNull();
  });

  it('ignores a sort value it does not know', () => {
    open('/sync?sort=sideways');
    expect(lastCall()[1]).toBe('newest');
  });

  it('says so when a search finds nothing, and offers a retry when loading fails', () => {
    useSyncRunsMock.mockReturnValue(result([]));
    const first = open('/sync?q=nothinghere');
    expect(screen.getByText('No runs match')).toBeInTheDocument();
    first.unmount();

    const refetch = vi.fn();
    useSyncRunsMock.mockReturnValue(result([], { data: undefined, isError: true, refetch }));
    open('/sync');
    fireEvent.click(screen.getByText('Try again'));
    expect(refetch).toHaveBeenCalled();
  });
});
