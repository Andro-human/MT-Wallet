import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FdDialog } from '../FdDialogs';
import type { FdForm, ManualRequest } from '@/hooks/useManualInvestments';

const mutateAsync = vi.fn();
const toast = vi.fn();

vi.mock('@/hooks/useBankAccounts', () => ({
  useBankAccounts: () => ({ data: [{ bankName: 'Example Bank' }] }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/hooks/useProfile', () => ({ useProfile: () => ({ data: { api_key: 'test-key' } }) }));
vi.mock('@/hooks/useManualInvestments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useManualInvestments')>()),
  useManualEntry: () => ({ mutateAsync, reset: vi.fn(), isPending: false, error: null }),
}));

const draft: FdForm = {
  asset_id: '11111111-1111-4111-8111-111111111111',
  bank: 'Example Bank',
  principal: 100000,
  start_date: '2025-01-01',
  maturity_date: '2026-01-01',
  rate: 7,
  interest: 'cumulative',
  frequency: 'quarterly',
  day_basis: '365',
  on_maturity: 'pay',
};

describe('FdDialog', () => {
  beforeEach(() => {
    mutateAsync.mockReset().mockResolvedValue(undefined);
  });

  it('previews the maturity amount and the effective yearly rate from the terms', () => {
    render(<FdDialog open onOpenChange={() => {}} draft={draft} mode="edit" />);
    expect(screen.getByText('₹1,07,185.90')).toBeTruthy();
    expect(screen.getByText(/7\.19% a year with compounding/)).toBeTruthy();
    expect(screen.getByText(/365 days/)).toBeTruthy();
  });

  it('sets the maturity date from a tenure', () => {
    render(<FdDialog open onOpenChange={() => {}} draft={draft} mode="edit" />);
    fireEvent.change(screen.getByLabelText('Tenure months'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('Tenure days'), { target: { value: '35' } });
    expect((screen.getByLabelText('Maturity date') as HTMLInputElement).value).toBe('2026-02-05');
    expect(screen.getByText('₹1,07,905.36')).toBeTruthy();
  });

  it('blocks saving until the figures are valid', () => {
    render(<FdDialog open onOpenChange={() => {}} draft={{ ...draft, principal: 0 }} mode="add" />);
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('sends the close of the old deposit and the new one in one save when renewing', async () => {
    const close: ManualRequest = { method: 'POST', path: '/fd/x/close', body: { date: '2026-01-01', amount_received: 107185.9 } };
    const onOpenChange = vi.fn();
    render(<FdDialog open onOpenChange={onOpenChange} draft={draft} mode="renew" before={[close]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Renew' }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    const [requests] = mutateAsync.mock.calls[0];
    expect(requests[0]).toBe(close);
    expect(requests[1]).toMatchObject({ method: 'PUT', path: '/fd', body: { principal: 100000, rate: 7 } });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
