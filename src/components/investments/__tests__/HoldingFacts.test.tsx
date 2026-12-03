import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { HoldingFacts } from '../HoldingParts';
import { computeHolding, type LedgerTxn } from '@/lib/investmentMath';
import type { FundHolding } from '@/hooks/useInvestments';

const row = (date: string, type: LedgerTxn['type'], units: number, amount: number): LedgerTxn => ({
  id: `${date}-${type}`,
  assetId: 's',
  accountRef: '',
  date,
  type,
  units,
  amount,
});
const short = [row('2026-03-01', 'buy', 5, 500), row('2026-04-01', 'sell', -15, -1800)];
const asFund = (h: ReturnType<typeof computeHolding>) =>
  ({ ...h, asset: { id: 's', name: 'Example Co', asset_class: 'in_stock', isin: null }, ledger: [], balances: [] }) as unknown as FundHolding;

describe('HoldingFacts for sales imported without their purchases', () => {
  it('says the units are unknown, does not call it sold, and does not blame a missing price', () => {
    render(<HoldingFacts holding={asFund(computeHolding('s', short, { assetId: 's', date: '2026-05-01', price: 120 }))} />);
    expect(screen.getByText('units unknown')).toBeTruthy();
    expect(screen.queryByText('all sold')).toBeNull();
    expect(screen.queryByText(/No price has been fetched/)).toBeNull();
    expect(screen.getByText(/How many are held is unknown/)).toBeTruthy();
  });

  it('names the statement it is valued from, with no contradictory mismatch line', () => {
    const h = computeHolding('s', short, { assetId: 's', date: '2026-05-01', price: 120 }, [
      { assetId: 's', accountRef: '', asOf: '2026-04-10', units: 30 },
    ]);
    render(<HoldingFacts holding={asFund(h)} />);
    expect(screen.getByText(/^30(\.0+)? shares$/)).toBeTruthy();
    expect(screen.getByText(/Valued at the units on the/)).toBeTruthy();
    expect(screen.queryByText(/Units do not match the statement/)).toBeNull();
  });
});

describe('HoldingRow for sales imported without their purchases', () => {
  it('shows no value rather than blaming a missing price', async () => {
    const { MemoryRouter } = await import('react-router-dom');
    const { HoldingRow } = await import('../HoldingParts');
    const h = asFund(computeHolding('s', short, { assetId: 's', date: '2026-05-01', price: 120 }));
    render(
      <MemoryRouter>
        <HoldingRow holding={h} index={0} to="/x" maxValue={1} />
      </MemoryRouter>,
    );
    expect(screen.getByText('no value')).toBeTruthy();
    expect(screen.queryByText('no price')).toBeNull();
  });

  it('asks for a newer statement when later sales exceed the last one', () => {
    const h = computeHolding('s', [...short, row('2026-04-20', 'sell', -40, -4800)], { assetId: 's', date: '2026-05-01', price: 120 }, [
      { assetId: 's', accountRef: '', asOf: '2026-04-10', units: 30 },
    ]);
    render(<HoldingFacts holding={asFund(h)} />);
    expect(screen.getByText(/import a newer statement/)).toBeTruthy();
    expect(screen.queryByText(/Units do not match the statement/)).toBeNull();
  });
});
