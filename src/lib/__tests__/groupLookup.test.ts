import { describe, it, expect } from 'vitest';
import { makeGroupFor } from '@/lib/groupLookup';

describe('makeGroupFor', () => {
  const groupFor = makeGroupFor([{ id: 'g1', name: 'Goa trip' }]);

  it('resolves a transaction to its group', () => {
    expect(groupFor({ group_id: 'g1' })).toEqual({ id: 'g1', name: 'Goa trip' });
  });

  it('returns null for ungrouped rows and for ids it does not know', () => {
    expect(groupFor({ group_id: null })).toBeNull();
    expect(groupFor({})).toBeNull();
    expect(groupFor({ group_id: 'deleted' })).toBeNull();
  });
});
