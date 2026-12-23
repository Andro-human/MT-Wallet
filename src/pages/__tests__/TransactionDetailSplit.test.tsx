import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactElement, ReactNode } from 'react';

import TransactionDetailPage from '../TransactionDetailPage';

const store = vi.hoisted(() => ({
  txn: null as Record<string, unknown> | null,
  parts: undefined as Record<string, unknown[]> | undefined,
  toasts: [] as { title?: string; action?: unknown }[],
  saves: [] as { transactionId: string; parts: unknown[] }[],
}));

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }));
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: (t: { title?: string }) => store.toasts.push(t) }),
}));
vi.mock('@/hooks/useTransactions', () => ({
  useTransaction: () => ({ data: store.txn, isLoading: false }),
  useUpdateTransaction: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/useSyncRuns', () => ({ useSyncRunForMessage: () => ({ data: null }) }));
vi.mock('@/hooks/useSubscriptions', () => ({ useAutoLinkSubscription: () => ({ mutateAsync: vi.fn() }) }));
vi.mock('@/hooks/useTransactionGroups', () => ({ useTransactionGroups: () => ({ data: [] }) }));
vi.mock('@/hooks/useCategories', () => ({
  useCategories: () => ({
    data: [
      { id: 'cat-food', name: 'Food', icon: 'F', slug: 'food' },
      { id: 'cat-grocery', name: 'Groceries', icon: 'G', slug: 'groceries' },
    ],
  }),
}));
vi.mock('@/hooks/useRefundLinks', () => ({
  useRefundAllocations: () => ({ data: {} }),
  useRefundLinksForOriginal: () => ({ data: [] }),
}));
vi.mock('@/hooks/useDuplicateLinks', () => ({
  useDuplicateTransactions: () => ({ data: [] }),
  useCreateDuplicateLink: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/useTxnEnrichment', () => ({
  useEnrichmentFor: () => ({ data: null }),
  useUpdateEnrichment: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/usePotentialDuplicates', () => ({ usePotentialDuplicates: () => [] }));
vi.mock('@/hooks/useBankAccounts', () => ({
  useBankAccounts: () => ({ data: [] }),
  parseBankAccount: () => ({ bankName: '', accountLast4: '' }),
}));
vi.mock('@/hooks/useTransactionParts', () => ({
  EMPTY_PARTS: {},
  useTransactionParts: () => ({ data: store.parts, isLoading: store.parts === undefined }),
}));
vi.mock('@/hooks/useSetTransactionParts', () => ({
  useSetTransactionParts: () => ({
    mutateAsync: async (input: { transactionId: string; parts: unknown[] }) => {
      store.saves.push(input);
    },
    isPending: false,
  }),
}));
vi.mock('@/components/subscriptions/CreateSubscriptionDialog', () => ({ CreateSubscriptionDialog: () => null }));
vi.mock('@/components/transactions/EditTransactionDialog', () => ({ EditTransactionDialog: () => null }));
vi.mock('@/components/transactions/CreateGroupDialog', () => ({ CreateGroupDialog: () => null }));
vi.mock('@/components/transactions/DeleteTransactionDialog', () => ({ DeleteTransactionDialog: () => null }));
vi.mock('@/components/transactions/LinkRefundDialog', () => ({ LinkRefundDialog: () => null }));
vi.mock('@/components/transactions/LinkDuplicateDialog', () => ({ LinkDuplicateDialog: () => null }));
vi.mock('@/components/transactions/BulkEditSuggestion', () => ({ BulkEditSuggestion: () => null }));
vi.mock('@/components/transactions/MerchantRulesDialog', () => ({ MerchantRulesDialog: () => null }));
vi.mock('@/components/transactions/SplitTransactionDialog', () => ({
  SplitTransactionDialog: ({ open }: { open: boolean }) => (open ? <div>split editor</div> : null),
}));
vi.mock('@/components/transactions/InlineEditableField', () => ({
  InlineEditableField: ({ value }: { value: ReactNode }) => <span>{String(value)}</span>,
}));
vi.mock('@/components/transactions/InlineSelectField', () => ({
  InlineSelectField: ({ displayValue }: { displayValue?: string }) => <span>{displayValue}</span>,
}));
vi.mock('@/components/transactions/InlineDateField', () => ({ InlineDateField: () => null }));

const order = {
  id: 't1',
  amount: 840,
  direction: 'debit',
  is_expense: true,
  is_income: false,
  category_id: 'cat-grocery',
  categories: { id: 'cat-grocery', name: 'Groceries', icon: 'G' },
  group_id: null,
  cashback_month: null,
  merchant: 'Shop',
  notes: 'milk + chips',
  bank_name: null,
  account_last4: null,
  transacted_at: '2026-09-07T10:00:00Z',
  created_at: '2026-09-07T10:00:00Z',
  needs_review: false,
  sms_id: null,
};

const part = (position: number, category_id: string | null, amount: number) => ({
  id: `t1-${position}`,
  transaction_id: 't1',
  position,
  label: `item ${position}`,
  category_id,
  amount,
  amount_entered: true,
});

const SAVED = { t1: [part(0, 'cat-grocery', 540), part(1, 'cat-food', 300)] };

const open = () =>
  render(
    <MemoryRouter initialEntries={['/transactions/t1']}>
      <Routes>
        <Route path="/transactions/:id" element={<TransactionDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );

type Undo = ReactElement<{ onClick: () => Promise<unknown> }> | undefined;

const removeSplit = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Remove split' }));
  await waitFor(() => expect(store.toasts).toHaveLength(1));
  expect(store.saves[0]).toEqual({ transactionId: 't1', parts: [] });
  expect(store.toasts[0].title).toBe('Split removed');
  return store.toasts[0].action as Undo;
};

describe('the transaction page, with a split', () => {
  beforeEach(() => {
    store.toasts = [];
    store.saves = [];
    store.txn = { ...order };
    store.parts = SAVED;
  });

  it('lists the parts in place of the category picker', () => {
    open();
    expect(screen.getByText('Split in 2 parts')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Split/ })).not.toBeInTheDocument();
  });

  it('removes the split, and Undo saves the same parts back', async () => {
    open();
    const undo = await removeSplit();
    await act(async () => {
      await undo!.props.onClick();
    });
    expect(store.saves[1]).toEqual({
      transactionId: 't1',
      parts: [
        { label: 'item 0', category_id: 'cat-grocery', amount: '540.00', amount_entered: true },
        { label: 'item 1', category_id: 'cat-food', amount: '300.00', amount_entered: true },
      ],
    });
  });

  it('offers no Undo where saving the parts back would be refused', async () => {
    store.txn = { ...order, amount: 900 };
    const outOfStep = open();
    expect(await removeSplit()).toBeUndefined();
    outOfStep.unmount();

    store.toasts = [];
    store.saves = [];
    store.txn = { ...order, direction: 'credit', is_expense: false, is_income: true };
    open();
    expect(screen.getByText(/ignored while it is a credit/)).toBeInTheDocument();
    expect(await removeSplit()).toBeUndefined();
  });

  it('does not offer Split until the parts have loaded, so a saved split is never edited blind', () => {
    store.parts = undefined;
    const loading = open();
    expect(screen.queryByRole('button', { name: /^Split/ })).not.toBeInTheDocument();
    loading.unmount();

    store.parts = {};
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Split into 2 parts' }));
    expect(screen.getByText('split editor')).toBeInTheDocument();
  });
});
