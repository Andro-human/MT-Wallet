import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { EditTransactionDialog } from '../EditTransactionDialog';
import { BulkEditSuggestion } from '../BulkEditSuggestion';
import { editFor, patchFor } from '@/lib/bulkEdit';
import type { TransactionWithCategory } from '@/types/database';

const updateMock = vi.fn(async (_input: unknown) => ({}));
const partsMock = vi.fn(() => ({ data: {} as Record<string, unknown[]> }));
const transactionsMock = vi.fn(() => ({ data: [] as unknown[] }));

const CATEGORIES = [
  { id: 'cat-grocery', name: 'Groceries', icon: '🛒' },
  { id: 'cat-food', name: 'Food & Dining', icon: '🍽️' },
];

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/hooks/useCategories', () => ({ useCategories: () => ({ data: CATEGORIES }) }));
vi.mock('@/hooks/useTransactionGroups', () => ({ useTransactionGroups: () => ({ data: [] }) }));
vi.mock('@/hooks/useBankAccounts', () => ({
  useBankAccounts: () => ({ data: [] }),
  parseBankAccount: () => ({ bankName: '', accountLast4: '' }),
}));
vi.mock('@/hooks/useMerchantMappings', () => ({ useMerchantMappings: () => ({ data: [] }) }));
vi.mock('@/hooks/useTransactions', () => ({
  useTransactions: () => transactionsMock(),
  useUpdateTransaction: () => ({ mutateAsync: updateMock, isPending: false }),
}));
vi.mock('@/hooks/useTransactionParts', () => ({ EMPTY_PARTS: {}, useTransactionParts: () => partsMock() }));
vi.mock('../CreateCategoryDialog', () => ({ CreateCategoryDialog: () => null }));
vi.mock('../CreateGroupDialog', () => ({ CreateGroupDialog: () => null }));
vi.mock('../CreateBankAccountDialog', () => ({ CreateBankAccountDialog: () => null }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ not: async () => ({ data: [] }) }) }) }),
  },
}));

const PARTS = [
  { position: 0, label: 'milk', category_id: 'cat-grocery', amount: 780, amount_entered: true },
  { position: 1, label: 'chips', category_id: 'cat-food', amount: 60, amount_entered: true },
];

const order = (id: string, day: string) =>
  ({
    id,
    merchant: 'Quickmart',
    amount: 840,
    direction: 'debit',
    is_expense: true,
    is_income: false,
    cashback_month: null,
    transacted_at: `${day}T10:28:00Z`,
    notes: 'milk + chips',
    bank_name: null,
    account_last4: null,
    category_id: 'cat-grocery',
    categories: CATEGORIES[0],
    group_id: null,
  }) as unknown as TransactionWithCategory;

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>;
}

beforeEach(() => {
  updateMock.mockClear();
  partsMock.mockReturnValue({ data: {} });
  transactionsMock.mockReturnValue({ data: [] });
});

describe('EditTransactionDialog on a split transaction', () => {
  const save = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(updateMock).toHaveBeenCalled());
    return (updateMock.mock.calls[0][0] as { updates: Record<string, unknown> }).updates;
  };

  it('does not offer the category and leaves it out of what it saves', async () => {
    partsMock.mockReturnValue({ data: { t1: PARTS } });
    render(wrap(<EditTransactionDialog transaction={order('t1', '2026-09-03')} open onOpenChange={() => {}} />));

    expect(screen.getByText('This transaction is split. Change its categories from Edit split.')).toBeInTheDocument();
    const updates = await save();
    expect('category_id' in updates).toBe(false);
    expect(updates).toMatchObject({ merchant: 'Quickmart', amount: 840, group_id: null });
  });

  it('still saves the category of a transaction that is not split', async () => {
    render(wrap(<EditTransactionDialog transaction={order('t1', '2026-09-03')} open onOpenChange={() => {}} />));

    expect(screen.queryByText(/This transaction is split/)).not.toBeInTheDocument();
    const updates = await save();
    expect(updates.category_id).toBe('cat-grocery');
  });
});

describe('BulkEditSuggestion for a category change', () => {
  const props = { merchantName: 'Quickmart', currentTransactionId: 'current', changeLabel: 'Food & Dining' };

  it('does not offer to recategorise a split transaction from the same merchant', async () => {
    transactionsMock.mockReturnValue({ data: [order('split', '2026-09-03'), order('plain', '2026-09-04')] });
    partsMock.mockReturnValue({ data: { split: PARTS } });
    render(wrap(<BulkEditSuggestion open onOpenChange={vi.fn()} field="category_id" newValue="cat-food" {...props} />));

    await waitFor(() => expect(screen.getByText(/Sep 4, 2026/)).toBeInTheDocument());
    expect(screen.queryByText(/Sep 3, 2026/)).not.toBeInTheDocument();
  });

  it('still offers a split transaction for a change that is not its category', async () => {
    transactionsMock.mockReturnValue({ data: [order('split', '2026-09-03'), order('plain', '2026-09-04')] });
    partsMock.mockReturnValue({ data: { split: PARTS } });
    render(wrap(<BulkEditSuggestion open onOpenChange={vi.fn()} field="is_expense" newValue={false} {...props} />));

    await waitFor(() => expect(screen.getByText(/Sep 3, 2026/)).toBeInTheDocument());
    expect(screen.getByText(/Sep 4, 2026/)).toBeInTheDocument();
    expect(screen.getAllByText('🛒')).toHaveLength(2);
  });
});

describe('editFor', () => {
  const edit = { categoryId: 'cat-food', groupId: 'g1', merchant: 'Shop' };
  const txn = { id: 'a', direction: 'debit', category_id: null, group_id: null, merchant: null, is_expense: true, is_income: false, cashback_month: null } as const;

  it('drops the category for a split transaction and keeps every other field', () => {
    expect(patchFor(txn, editFor(edit, true))).toEqual({ group_id: 'g1', merchant: 'Shop' });
    expect(patchFor(txn, editFor(edit, false))).toEqual({ category_id: 'cat-food', group_id: 'g1', merchant: 'Shop' });
    expect(edit).toEqual({ categoryId: 'cat-food', groupId: 'g1', merchant: 'Shop' });
  });

  it('leaves an edit with no category untouched', () => {
    const other = { counted: false };
    expect(editFor(other, true)).toBe(other);
    expect(patchFor(txn, editFor({ categoryId: null }, true))).toEqual({});
  });
});
