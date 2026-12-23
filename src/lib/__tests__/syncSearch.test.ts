import { describe, it, expect } from 'vitest';
import { isEmptySearch, parseSyncSearch, syncSearchArgs } from '@/lib/syncSearch';

// Wednesday 23 Dec 2026, mid-afternoon local time.
const NOW = new Date(2026, 11, 23, 15, 30);
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d);
const parse = (q: string) => parseSyncSearch(q, NOW);
const range = (q: string) => {
  const s = parse(q);
  return [s.from, s.to];
};
const clock = (q: string) => {
  const s = parse(q);
  return [s.timeFrom, s.timeTo];
};
const at = (hour: number, minute = 0) => hour * 60 + minute;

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

  it('reads an hour as that whole hour, on a 12 or 24 hour clock', () => {
    for (const q of ['9pm', '9 PM', '9:00pm', '21:00', 'at 9pm']) {
      expect(clock(q), q).toEqual([at(21), at(22)]);
      expect(parse(q), q).toMatchObject({ text: null, from: null, weekday: null });
    }
    expect(clock('12am')).toEqual([0, at(1)]);
    expect(clock('12pm')).toEqual([at(12), at(13)]);
    expect(clock('11pm')).toEqual([at(23), 0]);
    expect(parse('9pm').timeLabel).toBe('9 PM – 10 PM');
  });

  it('reads a time with minutes as the ten minutes from it', () => {
    for (const q of ['9:30pm', '9.30pm', '9:30 pm', '21:30']) {
      expect(clock(q), q).toEqual([at(21, 30), at(21, 40)]);
    }
    expect(clock('9:30')).toEqual([at(9, 30), at(9, 40)]);
    expect(clock('23:55')).toEqual([at(23, 55), 5]);
    expect(parse('9:30pm').timeLabel).toBe('9:30 PM – 9:40 PM');
  });

  it('reads a range of times', () => {
    for (const q of ['9pm-11pm', '9pm - 11pm', '9pm to 11pm', '9 pm to 11 pm', '9-11pm', '9pm-11', '21:00-23:00', 'between 9pm and 11pm', 'from 9pm to 11pm', '9pm till 11pm', '9pm until 11pm', '9pm\u201411pm']) {
      expect(clock(q), q).toEqual([at(21), at(23)]);
      expect(parse(q).text, q).toBeNull();
    }
    expect(clock('9:30-10:15pm')).toEqual([at(21, 30), at(22, 15)]);
    expect(clock('11-1pm')).toEqual([at(11), at(13)]);
    expect(clock('9am-5')).toEqual([at(9), at(17)]);
    expect(parse('9pm-11pm').timeLabel).toBe('9 PM – 11 PM');
  });

  it('reads a range that crosses midnight', () => {
    expect(clock('11pm-1am')).toEqual([at(23), at(1)]);
    expect(clock('10-2am')).toEqual([at(22), at(2)]);
    expect(clock('11pm-1')).toEqual([at(23), at(1)]);
    expect(clock('23:00-01:30')).toEqual([at(23), at(1, 30)]);
  });

  it('reads a time together with a date and text, in any order', () => {
    expect(parse('21 dec 9pm')).toMatchObject({ from: day(2026, 12, 21), to: day(2026, 12, 22), timeFrom: at(21), timeTo: at(22), text: null });
    expect(parse('9pm 21 dec')).toMatchObject({ from: day(2026, 12, 21), timeFrom: at(21), text: null });
    expect(parse('monday 9pm')).toMatchObject({ weekday: 1, timeFrom: at(21), text: null });
    expect(parse('monday at 9pm')).toMatchObject({ weekday: 1, timeFrom: at(21), text: null });
    expect(parse('9pm on monday')).toMatchObject({ weekday: 1, timeFrom: at(21), text: null });
    expect(parse('swiggy 9pm')).toMatchObject({ text: 'swiggy', timeFrom: at(21), from: null });
    expect(parse('9pm swiggy')).toMatchObject({ text: 'swiggy', timeFrom: at(21) });
    expect(parse('swiggy yesterday 9pm')).toMatchObject({ text: 'swiggy', from: day(2026, 12, 22), timeFrom: at(21) });
    expect(parse('swiggy 9pm yesterday')).toMatchObject({ text: 'swiggy', from: day(2026, 12, 22), timeFrom: at(21) });
    expect(parse('swiggy on monday at 9pm')).toMatchObject({ text: 'swiggy', weekday: 1, timeFrom: at(21) });
    expect(parse('hdfc zomato dec 9pm-11pm')).toMatchObject({ text: 'hdfc zomato', from: day(2026, 12, 1), timeFrom: at(21), timeTo: at(23) });
    expect(parse('sun 9pm')).toMatchObject({ weekday: 0, timeFrom: at(21), text: null });
    expect(parse('sun pharma 9pm')).toMatchObject({ text: 'sun pharma', weekday: null, timeFrom: at(21) });
  });

  it('reads a time in the middle of the query', () => {
    expect(parse('swiggy 9pm zomato')).toMatchObject({ text: 'swiggy zomato', timeFrom: at(21), from: null });
    expect(parse('swiggy 21 dec 9pm zomato')).toMatchObject({ text: 'swiggy zomato', from: day(2026, 12, 21), timeFrom: at(21) });
    expect(parse('swiggy 9pm on monday')).toMatchObject({ text: 'swiggy', weekday: 1, timeFrom: at(21) });
    expect(parse('9pm on monday swiggy')).toMatchObject({ text: 'swiggy', weekday: 1, timeFrom: at(21) });
    expect(parse('9pm swiggy 21 dec')).toMatchObject({ text: 'swiggy', from: day(2026, 12, 21), timeFrom: at(21) });
  });

  it('reads a short day or month word next to a time, wherever it sits', () => {
    expect(parse('mon 9pm swiggy')).toMatchObject({ text: 'swiggy', weekday: 1, timeFrom: at(21) });
    expect(parse('dec 9pm swiggy')).toMatchObject({ text: 'swiggy', from: day(2026, 12, 1), timeFrom: at(21) });
    expect(parse('9pm mon swiggy')).toMatchObject({ text: 'swiggy', weekday: 1, timeFrom: at(21) });
    expect(parse('swiggy 9pm mon')).toMatchObject({ text: 'swiggy', weekday: 1, timeFrom: at(21) });
    expect(parse('mon swiggy 9pm')).toMatchObject({ text: 'mon swiggy', weekday: null, timeFrom: at(21) });
    expect(parse('9pm "sun pharma"')).toMatchObject({ text: 'sun pharma', exact: true, weekday: null, timeFrom: at(21) });
  });

  it('reads after and before a time as open-ended', () => {
    expect(clock('after 9pm')).toEqual([at(21), 0]);
    expect(clock('since 9:30pm')).toEqual([at(21, 30), 0]);
    expect(clock('before 9am')).toEqual([0, at(9)]);
    expect(clock('until 9am')).toEqual([0, at(9)]);
    expect(parse('after 9pm')).toMatchObject({ text: null, timeLabel: '9 PM \u2013 12 AM' });
    expect(parse('before 9am').timeLabel).toBe('12 AM \u2013 9 AM');
    expect(parse('yesterday after 9pm')).toMatchObject({ text: null, from: day(2026, 12, 22), timeFrom: at(21), timeTo: 0 });
    expect(parse('swiggy on monday before 9:30am')).toMatchObject({ text: 'swiggy', weekday: 1, timeFrom: 0, timeTo: at(9, 30) });
    expect(parse('after 9pm-11pm')).toMatchObject({ text: 'after', timeFrom: at(21), timeTo: at(23) });
  });

  it('keeps the day of the month apart from the hour', () => {
    expect(parse('dec 9 9pm')).toMatchObject({ from: day(2026, 12, 9), timeFrom: at(21), timeTo: at(22), text: null });
    expect(parse('dec 5 10pm')).toMatchObject({ from: day(2026, 12, 5), timeFrom: at(22), text: null });
    expect(parse('9pm 11pm')).toMatchObject({ timeFrom: at(21), timeTo: at(22), text: '11pm' });
  });

  it('reads the hour, not a year, when a time follows a date', () => {
    expect(parse('21 dec 10 pm')).toMatchObject({ from: day(2026, 12, 21), timeFrom: at(22), text: null });
    expect(parse('10 pm 21 dec 25')).toMatchObject({ from: day(2025, 12, 21), timeFrom: at(22), text: null });
    expect(parse('21 dec 25 10:30')).toMatchObject({ from: day(2025, 12, 21), timeFrom: at(10, 30), text: null });
  });

  it('leaves numbers that do not say which time they mean as text or dates', () => {
    for (const q of ['9', '21', '10.30', '13pm', '0am', '24:00', '9:60', '9:5', 'i am', 'pm', '9pm-25', '10.30-11.30']) {
      expect(parse(q), q).toMatchObject({ text: q, timeFrom: null, timeTo: null, from: null });
    }
    expect(parse('9-11')).toMatchObject({ from: day(2026, 11, 9), timeFrom: null, text: null });
    expect(parse('"9pm"')).toMatchObject({ text: '9pm', exact: true, timeFrom: null });
  });

  it('counts a search by time alone as a search', () => {
    expect(isEmptySearch(parse('9pm'))).toBe(false);
  });

  it('builds the arguments for the database search', () => {
    const args = (q: string) => syncSearchArgs(parse(q), 'Asia/Kolkata');
    expect(args('"black friday"').p_text).toBe('"black friday"');
    expect(args('hdfc zomato').p_text).toBe('hdfc zomato');
    expect(args('monday')).toEqual({ p_text: null, p_from: null, p_to: null, p_weekday: 1, p_tz: 'Asia/Kolkata' });
    expect(args('swiggy 21 dec')).toEqual({
      p_text: 'swiggy',
      p_from: day(2026, 12, 21).toISOString(),
      p_to: day(2026, 12, 22).toISOString(),
      p_weekday: null,
      p_tz: 'Asia/Kolkata',
    });
    expect(args('monday 11pm-1am')).toEqual({
      p_text: null, p_from: null, p_to: null, p_weekday: 1, p_tz: 'Asia/Kolkata',
      p_time_from: at(23), p_time_to: at(1),
    });
    expect(args('12am')).toMatchObject({ p_time_from: 0, p_time_to: 60 });
  });
});
