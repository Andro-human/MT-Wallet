import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

import { SplitTransactionDialog } from '../SplitTransactionDialog';

const toastMock = vi.fn();
const saveMock = vi.fn(async (_input: unknown) => undefined);
const partsMock = vi.fn(() => ({ data: {} as Record<string, unknown[]> }));

vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: toastMock }) }));
vi.mock('@/hooks/useCategories', () => ({
  useCategories: () => ({
    data: [
      { id: 'cat-grocery', name: 'Groceries', icon: '🛒' },
      { id: 'cat-food', name: 'Food & Dining', icon: '🍽️' },
    ],
  }),
}));
vi.mock('@/hooks/useTransactionParts', () => ({ EMPTY_PARTS: {}, useTransactionParts: () => partsMock() }));
vi.mock('@/hooks/useSetTransactionParts', () => ({
  useSetTransactionParts: () => ({ mutateAsync: saveMock, isPending: false }),
}));
vi.mock('../CreateCategoryDialog', () => ({
  CreateCategoryDialog: ({ open, onCreated }: { open: boolean; onCreated: (id: string) => void }) =>
    open ? <button onClick={() => onCreated('cat-new')}>Save new category</button> : null,
}));

const order = { id: 't1', amount: 840, notes: 'milk + chips + detergent', category_id: 'cat-grocery' };

const name = (n: number) => screen.getByLabelText(`Part ${n} name`) as HTMLInputElement;
const amount = (n: number) => screen.getByLabelText(`Part ${n} amount`) as HTMLInputElement;
const type = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });
const saveButton = () => screen.getByRole('button', { name: 'Save split' });
const warning = () => screen.getByRole('status');

function open(transaction = order) {
  const onOpenChange = vi.fn();
  render(<SplitTransactionDialog open onOpenChange={onOpenChange} transaction={transaction} />);
  return onOpenChange;
}

describe('SplitTransactionDialog', () => {
  beforeEach(() => {
    toastMock.mockReset();
    saveMock.mockClear();
    partsMock.mockReturnValue({ data: {} });
  });

  it('opens with one row per item in the note, each showing the share it would get', () => {
    open();
    expect([name(1).value, name(2).value, name(3).value]).toEqual(['milk', 'chips', 'detergent']);
    expect([amount(1).placeholder, amount(2).placeholder, amount(3).placeholder]).toEqual(['280.00', '280.00', '280.00']);
    expect(screen.getByText('₹840.00 total · ₹840.00 shared equally by 3 parts')).toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });

  it('saves entered amounts as typed and shares the rest, in each row category', async () => {
    const onOpenChange = open();
    type(amount(2), '60');
    expect([amount(1).placeholder, amount(3).placeholder]).toEqual(['390.00', '390.00']);
    expect(screen.getByText('₹840.00 total · ₹60.00 entered · ₹780.00 shared equally by 2 parts')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: /Groceries/ })[1]);
    fireEvent.click(screen.getByText('Food & Dining'));
    fireEvent.click(saveButton());

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(saveMock).toHaveBeenCalledWith({
      transactionId: 't1',
      parts: [
        { label: 'milk', category_id: 'cat-grocery', amount: '390.00', amount_entered: false },
        { label: 'chips', category_id: 'cat-food', amount: '60.00', amount_entered: true },
        { label: 'detergent', category_id: 'cat-grocery', amount: '390.00', amount_entered: false },
      ],
    });
  });

  it('blocks amounts that miss the total and fits them in proportion on request', () => {
    open();
    type(amount(1), '500');
    type(amount(2), '200');
    type(amount(3), '100');
    expect(warning()).toHaveTextContent('The amounts add up to ₹800.00, ₹40.00 less than the transaction.');
    expect([...warning().querySelectorAll('.amount')].map((el) => el.textContent)).toEqual(['₹800.00', '₹40.00']);
    expect(saveButton()).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Fit to ₹840.00' }));
    expect([amount(1).value, amount(2).value, amount(3).value]).toEqual(['525', '210', '105']);
    expect(saveButton()).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Fit to ₹840.00' })).not.toBeInTheDocument();
  });

  it('blocks entered amounts that leave a blank part nothing', () => {
    open();
    type(amount(1), '500');
    type(amount(2), '360');
    expect(warning()).toHaveTextContent(
      'The amounts entered are ₹20.00 over the total. Lower an amount or remove the blank part.',
    );
    expect(saveButton()).toBeDisabled();
    expect(saveMock).not.toHaveBeenCalled();
  });

  it('blocks a part with no name and an amount that is not one', () => {
    open();
    type(name(2), '  ');
    expect(screen.getByText('Every part needs a name.')).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    type(name(2), 'chips');
    type(amount(1), '12.345');
    expect(warning()).toHaveTextContent('An amount has to be above ₹0, with at most two decimals.');
    expect(amount(1)).toHaveAttribute('aria-invalid', 'true');
    expect(saveButton()).toBeDisabled();
  });

  it('starts with two rows when the note lists nothing, and never drops below two', () => {
    open({ ...order, notes: 'weekly shop' });
    expect([name(1).value, name(2).value]).toEqual(['weekly shop', '']);
    expect(screen.getByRole('button', { name: 'Remove part 1' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Add a part' }));
    expect(name(3).value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Remove part 2' }));
    expect(screen.queryByLabelText('Part 3 name')).not.toBeInTheDocument();
  });

  it('reopens a saved split with typed amounts filled and worked-out shares blank', () => {
    partsMock.mockReturnValue({
      data: {
        t1: [
          { id: 'p1', transaction_id: 't1', position: 0, label: 'milk', category_id: 'cat-grocery', amount: 780, amount_entered: false },
          { id: 'p2', transaction_id: 't1', position: 1, label: 'chips', category_id: 'cat-food', amount: 60, amount_entered: true },
        ],
      },
    });
    open();
    expect(screen.getByText('Edit split')).toBeInTheDocument();
    expect([name(1).value, amount(1).value, amount(1).placeholder]).toEqual(['milk', '', '780.00']);
    expect([name(2).value, amount(2).value]).toEqual(['chips', '60']);
    expect(screen.queryByLabelText('Part 3 name')).not.toBeInTheDocument();
  });

  it('gives a category created from a row to that row', async () => {
    open();
    fireEvent.click(screen.getAllByRole('button', { name: /Groceries/ })[2]);
    fireEvent.click(screen.getByText('New category…'));
    fireEvent.click(screen.getByText('Save new category'));
    fireEvent.click(saveButton());

    await waitFor(() => expect(saveMock).toHaveBeenCalled());
    const { parts } = saveMock.mock.calls[0][0] as { parts: { category_id: string }[] };
    expect(parts.map((p) => p.category_id)).toEqual(['cat-grocery', 'cat-grocery', 'cat-new']);
  });

  it('keeps the dialog open and says why when the save is refused', async () => {
    saveMock.mockRejectedValueOnce(new Error('Parts add up to 800 but the transaction is 840'));
    const onOpenChange = open();
    fireEvent.click(saveButton());
    await waitFor(() => expect(toastMock).toHaveBeenCalled());
    expect(toastMock.mock.calls[0][0]).toMatchObject({
      title: 'Could not save the split',
      description: 'Parts add up to 800 but the transaction is 840',
    });
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
