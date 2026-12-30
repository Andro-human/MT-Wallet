import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

import { TransactionCard } from '../TransactionCard';
import type { TransactionWithCategory } from '@/types/database';

const txn = {
  id: 't1',
  merchant: 'Swiggy',
  amount: 193,
  direction: 'debit',
  is_expense: true,
  is_income: false,
  cashback_month: null,
  transacted_at: '2026-12-21T10:28:00Z',
  notes: 'lunch',
  categories: null,
  group_id: 'g1',
} as unknown as TransactionWithCategory;

describe('TransactionCard group tag', () => {
  it('shows the group with its icon and the full name on hover', () => {
    render(<TransactionCard transaction={txn} group={{ id: 'g1', name: 'Goa trip', icon: '🏖️' }} />);
    const tag = screen.getByTitle('Goa trip');
    expect(tag.textContent).toBe('🏖️ Goa trip');
  });

  it('shows no tag for a row without a group', () => {
    render(<TransactionCard transaction={txn} />);
    expect(screen.queryByTitle('Goa trip')).toBeNull();
  });
});

describe('TransactionCard for a split transaction', () => {
  const own = { ...txn, categories: { id: 'own', icon: '🛒', name: 'Groceries' } } as unknown as TransactionWithCategory;

  it('draws the category the split is mostly in and counts the others', () => {
    render(<TransactionCard transaction={own} split={{ category: { id: 'c1', icon: '🍕' }, more: 2 }} />);
    expect(screen.getByText('🍕')).toBeTruthy();
    expect(screen.queryByText('🛒')).toBeNull();
    expect(screen.getByLabelText('and 2 more categories').textContent).toBe('+2');
  });

  it('never falls back to the row category when the largest share has none', () => {
    render(<TransactionCard transaction={own} split={{ category: null, more: 1 }} />);
    expect(screen.queryByText('🛒')).toBeNull();
    expect(screen.getByText('📦')).toBeTruthy();
    expect(screen.getByLabelText('and 1 more category').textContent).toBe('+1');
  });

  it('shows no count when every part is in one category', () => {
    render(<TransactionCard transaction={own} split={{ category: { id: 'c1', icon: '🍕' }, more: 0 }} />);
    expect(screen.queryByLabelText(/more categor/)).toBeNull();
  });

  it('shows a share with the whole beneath, not as a refund', () => {
    const { container } = render(<TransactionCard transaction={own} netAmount={60} shareOf={840} />);
    expect(screen.getByText('of ₹840')).toBeTruthy();
    expect(container.querySelector('.line-through')).toBeNull();
    expect(container.textContent).toContain('60');
  });
});
