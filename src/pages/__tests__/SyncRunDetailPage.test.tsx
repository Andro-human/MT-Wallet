import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';

import SyncRunDetailPage from '../SyncRunDetailPage';

const transactionsMock = vi.fn();

vi.mock('@/components/layout/AppLayout', () => ({
  AppLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/transactions/AddTransactionDialog', () => ({ AddTransactionDialog: () => null }));
vi.mock('@/hooks/useReclassify', () => ({
  useMarkAsNotTransaction: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/hooks/useSyncRuns', () => ({
  useSyncRun: () => ({
    isLoading: false,
    data: {
      id: 'run-1',
      started_at: '2026-12-21T04:30:00Z',
      completed_at: null,
      duration_ms: 800,
      status: 'success',
      total_messages: 2,
      inserted: 1,
      skipped: 1,
      errors: 0,
      error_message: null,
      source: 'ios_shortcut',
      rowid_range: null,
      usage: null,
      messages: [
        { id: 111, sender: 'HDFCBK', body: 'Rs 320 debited to ZOMATO', timestamp: null },
        { id: 222, sender: 'AX-OTP', body: 'Your OTP is 1234', timestamp: null },
      ],
      details: [
        { sms_id: 111, status: 'inserted', transaction: { amount: 320, direction: 'debit', merchant: 'Zomato', category: null } },
        { sms_id: 222, status: 'skipped', reason: 'One-time password' },
      ],
    },
  }),
  useSyncRunTransactions: (runId: string, smsIds: number[]) => transactionsMock(runId, smsIds),
}));

const open = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/sync/:id" element={<SyncRunDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );

describe('SyncRunDetailPage', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
    transactionsMock.mockReturnValue({ data: new Map([[111, 'txn-1']]) });
  });

  it('opens on the overview when no message is asked for', () => {
    open('/sync/run-1');
    expect(screen.queryByText('HDFCBK')).toBeNull();
    expect(transactionsMock).toHaveBeenLastCalledWith('run-1', [111]);
  });

  it('opens a linked message expanded and in view, with a way to its transaction', () => {
    open('/sync/run-1?msg=111');
    expect(screen.getByText('Raw SMS')).toBeInTheDocument();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);

    const links = screen.getAllByRole('link', { name: /Open transaction/ });
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('/transactions/txn-1');
  });

  it('ignores a message id that is not a number', () => {
    open('/sync/run-1?msg=abc');
    expect(screen.queryByText('HDFCBK')).toBeNull();
  });
});
