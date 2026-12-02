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
  it('says the units are unknown, never prints negative units, and does not blame a missing price', () => {
    render(<HoldingFacts holding={asFund(computeHolding('s', short, { assetId: 's', date: '2026-05-01', price: 120 }))} />);
    expect(screen.getByText('units unknown')).toBeTruthy();
    expect(screen.queryByText(/-10/)).toBeNull();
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
