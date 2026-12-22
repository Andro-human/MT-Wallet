import { describe, it, expect } from 'vitest';
import { isEmptySearch, parseSyncSearch, searchTextParam } from '@/lib/syncSearch';

// Wednesday 23 Dec 2026, mid-afternoon local time.
const NOW = new Date(2026, 11, 23, 15, 30);
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d);
const parse = (q: string) => parseSyncSearch(q, NOW);
const range = (q: string) => {
  const s = parse(q);
  return [s.from, s.to];
};

describe('parseSyncSearch', () => {
  it('treats nothing typed as no search', () => {
    expect(isEmptySearch(parse('   '))).toBe(true);
    expect(isEmptySearch(parse('swiggy'))).toBe(false);
  });

  it('keeps ordinary words as text', () => {
    expect(parse('  acme technologies ')).toMatchObject({ text: 'acme technologies', from: null, weekday: null });
  });

  it('reads a single date in the forms people type', () => {
    const expected = [day(2026, 12, 21), day(2026, 12, 22)];
    for (const q of ['21 dec', 'Dec 21', '21st December', '21 dec 2026', 'dec 21, 2026', '21 dec 26', '21/12', '21/12/26', '21-12-2026', '2026-12-21', 'mon 21 dec']) {
      expect(range(q), q).toEqual(expected);
      expect(parse(q).text, q).toBeNull();
    }
    expect(parse('21 dec').dateLabel).toBe('Mon, 21 Dec 2026');
  });

  it('reads today and yesterday', () => {
    expect(range('today')).toEqual([day(2026, 12, 23), day(2026, 12, 24)]);
    expect(range('Yesterday')).toEqual([day(2026, 12, 22), day(2026, 12, 23)]);
    expect(parse('today').dateLabel).toBe('Today');
  });

  it('reads "last" before a weekday as the most recent one before today', () => {
    expect(range('last monday')).toEqual([day(2026, 12, 21), day(2026, 12, 22)]);
    expect(range('last wednesday')).toEqual([day(2026, 12, 16), day(2026, 12, 17)]);
    expect(range('last fri')).toEqual([day(2026, 12, 18), day(2026, 12, 19)]);
    expect(parse('swiggy last monday')).toMatchObject({ text: 'swiggy', from: day(2026, 12, 21), weekday: null });
    expect(parse('last order')).toMatchObject({ text: 'last order', from: null });
  });

  it('puts a date with no year in the past, never the future', () => {
    expect(range('25 dec')).toEqual([day(2025, 12, 25), day(2025, 12, 26)]);
    expect(range('23 dec')).toEqual([day(2026, 12, 23), day(2026, 12, 24)]);
    expect(range('29 feb')).toEqual([day(2024, 2, 29), day(2024, 3, 1)]);
    expect(range('21 dec 25')).toEqual([day(2025, 12, 21), day(2025, 12, 22)]);
  });

  it('reads a weekday as every such day', () => {
    expect(parse('monday')).toMatchObject({ weekday: 1, from: null, to: null, text: null, dateLabel: 'Every Monday' });
    expect(parse('Sun').weekday).toBe(0);
    expect(parse('thurs').weekday).toBe(4);
  });

  it('reads a month, alone or with a year', () => {
    expect(range('nov')).toEqual([day(2026, 11, 1), day(2026, 12, 1)]);
    expect(range('december 2025')).toEqual([day(2025, 12, 1), day(2026, 1, 1)]);
    expect(parse('nov').dateLabel).toBe('November 2026');
  });

  it('takes a date from the start or end and leaves the rest as text', () => {
    expect(parse('swiggy 21 dec')).toMatchObject({ text: 'swiggy', from: day(2026, 12, 21) });
    expect(parse('21/12 HDFC bank')).toMatchObject({ text: 'HDFC bank', from: day(2026, 12, 21) });
    expect(parse('swiggy on 21 dec 2026')).toMatchObject({ text: 'swiggy', from: day(2026, 12, 21) });
    expect(parse('otp yesterday')).toMatchObject({ text: 'otp', from: day(2026, 12, 22) });
    expect(parse('monday swiggy')).toMatchObject({ text: 'swiggy', weekday: 1 });
    expect(parse('failed in dec 2026')).toMatchObject({ text: 'failed', from: day(2026, 12, 1) });
  });

  it('reads a short day or month word after the text', () => {
    expect(parse('swiggy dec')).toMatchObject({ text: 'swiggy', from: day(2026, 12, 1), to: day(2027, 1, 1) });
    expect(parse('swiggy december')).toMatchObject({ text: 'swiggy', from: day(2026, 12, 1) });
    expect(parse('failed in nov')).toMatchObject({ text: 'failed', from: day(2026, 11, 1) });
    expect(parse('otp fri')).toMatchObject({ text: 'otp', weekday: 5 });
  });

  it('drops a joining word even when nothing else is left', () => {
    expect(parse('on monday')).toMatchObject({ text: null, weekday: 1 });
    expect(parse('from 21 dec')).toMatchObject({ text: null, from: day(2026, 12, 21) });
    expect(parse('in nov')).toMatchObject({ text: null, from: day(2026, 11, 1) });
    expect(parse('on')).toMatchObject({ text: 'on', weekday: null, from: null });
  });

  it('does not read short day or month words at the start of a longer query', () => {
    expect(parse('sun pharma')).toMatchObject({ text: 'sun pharma', weekday: null, from: null });
    expect(parse('may i help')).toMatchObject({ text: 'may i help', from: null });
    expect(parse('jan dhan')).toMatchObject({ text: 'jan dhan', from: null });
    expect(parse('last sun pharma')).toMatchObject({ text: 'last sun pharma', from: null });
  });

  it('treats words that are also object property names as text', () => {
    for (const q of ['constructor', '__proto__', 'toString', 'hasOwnProperty 21', 'valueOf 2026', '21 constructor']) {
      expect(parse(q), q).toMatchObject({ text: q, from: null, weekday: null });
    }
    expect(parse('constructor 21 dec')).toMatchObject({ text: 'constructor', from: day(2026, 12, 21) });
  });

  it('leaves amounts and impossible dates as text', () => {
    for (const q of ['141.22', '10.12', '21', '2026', '31 feb', 'swiggy 31 feb', '45/12', '12/13']) {
      expect(parse(q), q).toMatchObject({ text: q, from: null, weekday: null });
    }
  });

  it('searches quoted words literally', () => {
    expect(parse('"may"')).toMatchObject({ text: 'may', exact: true, from: null, weekday: null });
    expect(parse('"black friday"')).toMatchObject({ text: 'black friday', exact: true, weekday: null });
    expect(parse('"black friday" 21 dec')).toMatchObject({ text: 'black friday', exact: true, from: day(2026, 12, 21) });
    expect(isEmptySearch(parse('""'))).toBe(true);
  });

  it('sends quoted text as one phrase and other text as separate words', () => {
    expect(searchTextParam(parse('"black friday"'))).toBe('"black friday"');
    expect(searchTextParam(parse('hdfc zomato'))).toBe('hdfc zomato');
    expect(parse('hdfc zomato').exact).toBe(false);
    expect(searchTextParam(parse('monday'))).toBeNull();
  });
});
