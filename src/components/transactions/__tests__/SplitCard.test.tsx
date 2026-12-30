import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { SplitCard } from '../SplitCard';
import { splitBreakdown } from '@/lib/splitDisplay';
import type { SplitPart } from '@/lib/splitMath';

const categories = [
  { id: 'cat-grocery', name: 'Groceries', icon: '🛒' },
  { id: 'cat-food', name: 'Food & Dining', icon: '🍽️' },
];

const part = (position: number, label: string, category_id: string | null, amount: number, amount_entered = true): SplitPart => ({
  position,
  label,
  category_id,
  amount,
  amount_entered,
});

const ORDER = [
  part(1, 'chips', 'cat-food', 60),
  part(0, 'milk', 'cat-grocery', 390, false),
  part(2, 'detergent', null, 390, false),
];

const show = (props: Partial<Parameters<typeof SplitCard>[0]> = {}) => {
  const onEdit = vi.fn();
  const onRemove = vi.fn();
  render(
    <MemoryRouter>
      <SplitCard parts={ORDER} amount={840} net={840} categories={categories} onEdit={onEdit} onRemove={onRemove} {...props} />
    </MemoryRouter>,
  );
  return { onEdit, onRemove };
};

describe('splitBreakdown', () => {
  it('lists parts in order with what each was saved as and counts for', () => {
    expect(splitBreakdown(ORDER, 840, 840)).toEqual({
      lines: [
        { label: 'milk', categoryId: 'cat-grocery', stored: 390, counted: 390, entered: false },
        { label: 'chips', categoryId: 'cat-food', stored: 60, counted: 60, entered: true },
        { label: 'detergent', categoryId: null, stored: 390, counted: 390, entered: false },
      ],
      storedTotal: 840,
      outOfStep: false,
    });
  });

  it('shrinks every part in proportion after a refund, to the paisa', () => {
    const { lines, outOfStep } = splitBreakdown(ORDER, 840, 700);
    expect(lines.map((l) => l.counted)).toEqual([325, 50, 325]);
    expect(lines.map((l) => l.stored)).toEqual([390, 60, 390]);
    expect(outOfStep).toBe(false);
  });

  it('scales to an amount edited after the split and says the two are out of step', () => {
    const { lines, storedTotal, outOfStep } = splitBreakdown(ORDER, 900, 900);
    expect(lines.reduce((sum, l) => sum + Math.round(l.counted * 100), 0)).toBe(90000);
    expect([storedTotal, outOfStep]).toEqual([840, true]);
  });

  it('counts nothing when the whole transaction was refunded', () => {
    expect(splitBreakdown(ORDER, 840, 0).lines.map((l) => l.counted)).toEqual([0, 0, 0]);
  });
});

describe('SplitCard', () => {
  it('lists each part with its category and amount, marking worked-out shares', () => {
    show();
    expect(screen.getByText('Split in 3 parts')).toBeInTheDocument();
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual(['milk🛒Groceries≈₹390.00', 'chips🍽️Food & Dining₹60.00', 'detergentNo category≈₹390.00']);
    expect(screen.getByText('≈ is a share the app worked out, not an amount you entered.')).toBeInTheDocument();
    expect(screen.queryByText(/counts/)).not.toBeInTheDocument();
  });

  it('links each part to its category view', () => {
    show();
    expect(screen.getByRole('link', { name: /Groceries/ })).toHaveAttribute('href', '/transactions?category=cat-grocery');
    expect(screen.getByRole('link', { name: 'No category' })).toHaveAttribute('href', '/transactions?uncat=1');
  });

  it('shows what each part counts for after a refund', () => {
    show({ net: 700 });
    expect(screen.getByText('counts ₹50.00')).toBeInTheDocument();
    expect(screen.getAllByText('counts ₹325.00')).toHaveLength(2);
    expect(screen.getByText(/was refunded, so every part counts for less/).textContent).toBe(
      '₹140.00 was refunded, so every part counts for less.',
    );
  });

  it('says when the parts no longer add up to the transaction', () => {
    show({ amount: 900, net: 900 });
    expect(screen.getByText(/Each part is scaled to fit until you edit the split/).textContent).toBe(
      'The parts add up to ₹840.00 and the transaction is ₹900.00. Each part is scaled to fit until you edit the split.',
    );
  });

  it('offers editing and removing', () => {
    const { onEdit, onRemove } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Edit split' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove split' }));
    expect([onEdit.mock.calls.length, onRemove.mock.calls.length]).toEqual([1, 1]);
  });
});
