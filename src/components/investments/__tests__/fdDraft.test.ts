import { describe, expect, it } from 'vitest';
import { fdDraftFrom } from '../fdDraft';
import type { FundHolding } from '@/hooks/useInvestments';

const unreadable = (terms: Record<string, unknown>) =>
  ({
    assetId: 'a1',
    fd: null,
    asset: { terms },
    ledger: [{ txn_type: 'contribution', amount: 25000 }],
  }) as unknown as FundHolding;

describe('fdDraftFrom', () => {
  it('offers the raw terms of a deposit that no longer parses, so it can be corrected', () => {
    const draft = fdDraftFrom(
      unreadable({ start_date: '2025-01-01', maturity_date: '2026-01-01', rate: 7, interest: 'payout', convention: 'pnb' }),
    );
    expect(draft).toMatchObject({
      asset_id: 'a1',
      convention: 'kotak',
      principal: 25000,
      start_date: '2025-01-01',
      maturity_date: '2026-01-01',
      rate: 7,
      interest: 'payout',
    });
  });

  it('fills what is missing with the defaults of a new deposit', () => {
    const draft = fdDraftFrom(unreadable({ rate: 'x', interest: 'other' }));
    expect(draft).toMatchObject({ rate: 0, interest: 'cumulative', frequency: 'quarterly', on_maturity: 'pay' });
  });
});
