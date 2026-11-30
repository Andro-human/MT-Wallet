import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { CombinedTransactionCard } from '../CombinedTransactionCard';
import { makeNetAmountFor } from '@/lib/dayLedger';
import type { TransactionWithCategory } from '@/types/database';

const credit = (id: string, merchant: string, amount: number) =>
  ({
    id,
    merchant,
    amount,
    direction: 'credit',
    is_income: true,
    is_expense: false,
    cashback_month: null,
    transacted_at: '2026-11-30T14:11:34Z',
    bank_name: null,
    account_last4: null,
    notes: null,
    categories: null,
  }) as unknown as TransactionWithCategory;

const members = [credit('axis', 'Axis Bank', 100), credit('swiggy', 'Swiggy', 100)];

describe('CombinedTransactionCard', () => {
  it('nets a member credit that is partly used as a refund', () => {
    render(
      <MemoryRouter>
        <CombinedTransactionCard
          members={members}
          netAmountFor={makeNetAmountFor(true, {}, { swiggy: 60 })}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button').textContent).toContain('140');

    fireEvent.click(screen.getByRole('button'));
    const [axis, swiggy] = screen.getAllByRole('link');
    expect(swiggy.textContent).toContain('40');
    expect(swiggy.querySelector('.line-through')?.textContent).toBe('₹100');
    expect(axis.querySelector('.line-through')).toBeNull();
  });

  it('shows raw amounts when no refund touches the members', () => {
    render(
      <MemoryRouter>
        <CombinedTransactionCard members={members} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button').textContent).toContain('200');
  });
});
