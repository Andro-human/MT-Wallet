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

  it('tags the parent when every leg shares a group, and each leg when they differ', () => {
    const groups: Record<string, { id: string; name: string }> = {
      g1: { id: 'g1', name: 'Goa trip' },
      g2: { id: 'g2', name: 'Home' },
    };
    const groupFor = (t: TransactionWithCategory) => (t.group_id ? groups[t.group_id] : null);
    const inGroup = (id: string, groupId: string) => ({ ...credit(id, id, 100), group_id: groupId });

    const shared = render(
      <MemoryRouter>
        <CombinedTransactionCard members={[inGroup('a', 'g1'), inGroup('b', 'g1')]} groupFor={groupFor} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getAllByTitle('Goa trip')).toHaveLength(1);
    expect(screen.getByRole('button').contains(screen.getByTitle('Goa trip'))).toBe(true);
    shared.unmount();

    render(
      <MemoryRouter>
        <CombinedTransactionCard members={[inGroup('a', 'g1'), inGroup('b', 'g2')]} groupFor={groupFor} />
      </MemoryRouter>,
    );
    const parent = screen.getByRole('button');
    fireEvent.click(parent);
    const [legA, legB] = screen.getAllByRole('link');
    expect(parent.querySelector('[title]')).toBeNull();
    expect(legA.querySelector('[title="Goa trip"]')).not.toBeNull();
    expect(legB.querySelector('[title="Home"]')).not.toBeNull();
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
