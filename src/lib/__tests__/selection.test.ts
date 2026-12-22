import { describe, it, expect } from 'vitest';
import { allSelected, toggleIds } from '@/lib/selection';

describe('day-level selection', () => {
  it('adds the whole day to what is already selected', () => {
    const next = toggleIds(new Set(['other', 'a']), ['a', 'b', 'c']);
    expect([...next].sort()).toEqual(['a', 'b', 'c', 'other']);
  });

  it('clears only that day when every row of it is selected', () => {
    const next = toggleIds(new Set(['other', 'a', 'b']), ['a', 'b']);
    expect([...next]).toEqual(['other']);
  });

  it('does not mutate the previous selection', () => {
    const prev = new Set(['a']);
    toggleIds(prev, ['a', 'b']);
    expect([...prev]).toEqual(['a']);
  });

  it('reports a day as selected only when all of its rows are', () => {
    expect(allSelected(new Set(['a', 'b']), ['a', 'b'])).toBe(true);
    expect(allSelected(new Set(['a']), ['a', 'b'])).toBe(false);
    expect(allSelected(new Set(['a']), [])).toBe(false);
  });
});
