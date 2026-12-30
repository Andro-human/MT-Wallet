import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import TransactionsPage from '../TransactionsPage';
import { viewCategory } from '@/lib/categoryView';
import { groupParts, type TransactionPart } from '@/lib/splitMath';

const FOOD = 'cat-food';
const GROCERY = 'cat-grocery';

const data = vi.hoisted(() => ({
  rows: [] as unknown[],
  parts: {} as Record<string, unknown[]>,
  refundTotals: {} as Record<string, number>,
}));

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/components/layout/AppLayout', () => ({
  AppLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/transactions/ActivitySummary', () => ({ ActivitySummary: () => null }));
vi.mock('@/components/transactions/AddTransactionDialog', () => ({ AddTransactionDialog: () => null }));
vi.mock('@/components/transactions/DuplicateSuggestionsCard', () => ({ DuplicateSuggestionsCard: () => null }));
vi.mock('@/components/transactions/BulkEditDialog', () => ({ BulkEditDialog: () => null }));
vi.mock('@/components/transactions/ReviewResumeBanner', () => ({ ReviewResumeBanner: () => null }));
vi.mock('@/components/dashboard/SpendingDonut', () => ({
  SpendingDonut: ({ data: slices }: { data: { name: string; value: number }[] }) => (
    <ul aria-label="donut">
      {slices.map((s) => (
        <li key={s.name}>{`${s.name} ${s.value}`}</li>
      ))}
    </ul>
  ),
}));
vi.mock('@/hooks/useActivityTransactions', () => ({
  useActivityTransactions: (filters: { categoryId?: string; uncategorized?: boolean }) => ({
    transactions: data.rows,
    categoryKey: viewCategory(filters.categoryId, filters.uncategorized),
    isLoading: false,
  }),
}));
vi.mock('@/hooks/useTransactionParts', () => ({
  EMPTY_PARTS: {},
  useTransactionParts: () => ({ data: data.parts, isLoading: false }),
}));
vi.mock('@/hooks/useFinanceData', () => ({
  useFinanceContext: () => ({
    refundTotals: data.refundTotals,
    refundAllocations: {},
    duplicateExcludeIds: new Set<string>(),
    partsByTxn: data.parts,
    isReady: true,
  }),
}));
vi.mock('@/hooks/useCategories', () => ({
  useCategories: () => ({
    data: [
      { id: 'cat-food', name: 'Food', icon: 'F', color: '#111111' },
      { id: 'cat-grocery', name: 'Groceries', icon: 'G', color: '#222222' },
    ],
  }),
}));
vi.mock('@/hooks/useTransactionGroups', () => ({ useTransactionGroups: () => ({ data: [] }) }));
vi.mock('@/hooks/useBankAccounts', () => ({ useBankAccounts: () => ({ data: [] }) }));
vi.mock('@/hooks/usePotentialDuplicates', () => ({
  usePotentialDuplicatesList: () => ({ pairs: [], dismiss: vi.fn() }),
}));
vi.mock('@/hooks/useCombinedTransactions', () => ({
  useCombineMaps: () => ({ data: undefined }),
  useCreateCombine: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUncombine: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/hooks/useProfile', () => ({ useProfile: () => ({ data: { enable_review_mode: false } }) }));
vi.mock('@/hooks/useReviewBookmark', () => ({
  useReviewBookmark: () => null,
  useSetReviewBookmark: () => ({ mutate: vi.fn() }),
}));

const txn = (id: string, day: string, amount: number, category_id: string | null, over: Record<string, unknown> = {}) => ({
  id,
  amount,
  transacted_at: `2026-09-${day}T10:00:00`,
  created_at: `2026-09-${day}T10:00:00`,
  direction: 'debit',
  is_expense: true,
  is_income: false,
  category_id,
  categories: null,
  group_id: null,
  cashback_month: null,
  merchant: id,
  notes: null,
  bank_name: null,
  account_last4: null,
  needs_review: false,
  ...over,
});

const part = (transaction_id: string, position: number, category_id: string | null, amount: number): TransactionPart => ({
  id: `${transaction_id}-${position}`,
  transaction_id,
  position,
  label: `item ${position}`,
  category_id,
  amount,
  amount_entered: true,
});

const open = (url: string, refundTotals: Record<string, number> = {}) => {
  data.rows = [txn('order', '07', 840, GROCERY), txn('dinner', '05', 300, FOOD), txn('lunch', '03', 60, FOOD)];
  data.parts = groupParts([part('order', 0, GROCERY, 540), part('order', 1, FOOD, 200), part('order', 2, null, 100)]);
  data.refundTotals = refundTotals;
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <TransactionsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

const rowFor = (id: string) => document.querySelector(`a[href="/transactions/${id}"]`) as HTMLElement;
const rowOrder = () =>
  [...document.querySelectorAll('a[href^="/transactions/"]')].map((a) => a.getAttribute('href')!.split('/').pop());
const spent = () => screen.getByText('Spent').parentElement!.textContent;
const donut = () => [...screen.getByLabelText('donut').querySelectorAll('li')].map((li) => li.textContent);

describe("Activity, in a category's view", () => {
  it('draws a split transaction as its share there, of the whole', () => {
    open(`/transactions?category=${FOOD}`);
    expect(rowFor('order').textContent).toContain('200');
    expect(rowFor('order').textContent).toContain('of ₹840');
    expect(rowFor('order').querySelector('.line-through')).toBeNull();
    expect(rowFor('lunch').textContent).not.toContain('of ₹');
  });

  it('Spent and the donut count only what was spent in the category', () => {
    open(`/transactions?category=${FOOD}`);
    expect(spent()).toContain('₹560');
    expect(donut()).toEqual(['Food 560']);
  });

  it('sorts by the share when sorting by amount', () => {
    open(`/transactions?category=${FOOD}&sort=amount`);
    expect(rowOrder()).toEqual(['dinner', 'order', 'lunch']);
  });

  it('a refund shrinks the share and the whole together', () => {
    open(`/transactions?category=${FOOD}`, { order: 420 });
    expect(rowFor('order').textContent).toContain('100');
    expect(rowFor('order').textContent).toContain('of ₹420');
    expect(spent()).toContain('₹460');
  });

  it('the uncategorised view shows the share with no category', () => {
    open('/transactions?uncat=1');
    expect(rowFor('order').textContent).toContain('100');
    expect(rowFor('order').textContent).toContain('of ₹840');
  });
});

describe('Activity, in any other view', () => {
  it('shows a split transaction whole, and the donut takes every share', () => {
    open('/transactions?merchant=order');
    expect(rowFor('order').textContent).toContain('840');
    expect(rowFor('order').textContent).not.toContain('of ₹');
    expect(spent()).toContain('₹1,200');
    expect(donut().sort()).toEqual(['Food 560', 'Groceries 540', 'Uncategorized 100']);
  });

  it('sorts by the whole amount', () => {
    open('/transactions?merchant=order&sort=amount');
    expect(rowOrder()).toEqual(['order', 'dinner', 'lunch']);
  });
});
