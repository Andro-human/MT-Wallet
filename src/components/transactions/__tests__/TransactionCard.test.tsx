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
