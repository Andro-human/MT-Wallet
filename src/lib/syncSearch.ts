import { addDays, addMonths, format, startOfDay } from 'date-fns';

export interface SyncSearch {
  /** Free text to match inside messages; null when the query is only a date. */
  text: string | null;
  /** True when the text was typed in quotes: matched as one phrase, not word by word. */
  exact: boolean;
  /** Local start of the range, inclusive. */
  from: Date | null;
  /** Local end of the range, exclusive. */
  to: Date | null;
  /** 0 = Sunday .. 6 = Saturday; every such day, not one date. */
  weekday: number | null;
  /** How the date part was understood, for showing back to the user. */
  dateLabel: string | null;
}

type DatePart = Pick<SyncSearch, 'from' | 'to' | 'weekday' | 'dateLabel'>;

/** Where the tokens sit in what was typed. A bare short word ("sun", "may")
 *  is read as a date everywhere but at the head, where it usually starts a
 *  name: "sun pharma", "jan dhan". */
type Position = 'whole' | 'head' | 'tail';

const EMPTY: SyncSearch = { text: null, exact: false, from: null, to: null, weekday: null, dateLabel: null };

const WEEKDAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
// Maps, not plain objects: a typed word like "constructor" must not find an inherited key.
const WEEKDAY_SHORT = new Map(Object.entries({
  sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6,
}));
const MONTHS = new Map(Object.entries({
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4,
  jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8,
  oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
}));
const CONNECTORS = new Set(['on', 'in', 'from']);
const MAX_DATE_TOKENS = 4;

function weekdayOf(token: string, allowShort: boolean): number | null {
  const full = WEEKDAY_NAMES.indexOf(token);
  if (full >= 0) return full;
  return allowShort ? WEEKDAY_SHORT.get(token) ?? null : null;
}

function monthOf(token: string): number | null {
  return MONTHS.get(token) ?? null;
}

function dayOfMonth(token: string): number | null {
  const m = /^(\d{1,2})(st|nd|rd|th)?$/.exec(token);
  return m ? Number(m[1]) : null;
}

function yearOf(token: string, allowTwoDigits = false): number | null {
  if (/^\d{4}$/.test(token)) return Number(token);
  if (allowTwoDigits && /^\d{2}$/.test(token)) return 2000 + Number(token);
  return null;
}

function validDate(y: number, m: number, d: number): Date | null {
  const date = new Date(y, m, d);
  return date.getFullYear() === y && date.getMonth() === m && date.getDate() === d ? date : null;
}

function oneDay(date: Date, label?: string): DatePart {
  return { from: date, to: addDays(date, 1), weekday: null, dateLabel: label ?? format(date, 'EEE, d MMM yyyy') };
}

function isOneDay(part: DatePart): boolean {
  return !!part.from && !!part.to && addDays(part.from, 1).getTime() === part.to.getTime();
}

/** A day with no year means its latest occurrence that is not in the future. */
function latestDay(month: number, day: number, now: Date): Date | null {
  for (let year = now.getFullYear(); year >= now.getFullYear() - 8; year--) {
    const date = validDate(year, month, day);
    if (date && date <= now) return date;
  }
  return null;
}

function wholeMonth(year: number, month: number): DatePart {
  const from = new Date(year, month, 1);
  return { from, to: addMonths(from, 1), weekday: null, dateLabel: format(from, 'MMMM yyyy') };
}

function numericDate(token: string, now: Date): Date | null {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(token);
  if (iso) return validDate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));

  // Day first, as written in India. A dot is not a separator: 10.12 is an amount.
  const dmy = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?$/.exec(token);
  if (!dmy) return null;
  const day = Number(dmy[1]);
  const month = Number(dmy[2]) - 1;
  if (month < 0 || month > 11) return null;
  if (dmy[3] === undefined) return latestDay(month, day, now);
  const year = dmy[3].length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
  return validDate(year, month, day);
}

/** Reads these tokens as exactly one date expression, or returns null. */
function readDate(tokens: string[], now: Date, position: Position): DatePart | null {
  const t = tokens.map((x) => x.replace(/,$/, ''));
  const shortWords = position !== 'head';
  const today = startOfDay(now);

  if (t.length > 1 && weekdayOf(t[0], true) !== null) {
    const rest = readDate(t.slice(1), now, position);
    if (rest && isOneDay(rest)) return rest;
  }

  if (t.length === 1) {
    const [a] = t;
    if (a === 'today') return oneDay(today, 'Today');
    if (a === 'yesterday') return oneDay(addDays(today, -1), 'Yesterday');
    const weekday = weekdayOf(a, shortWords);
    if (weekday !== null) {
      const name = WEEKDAY_NAMES[weekday];
      return { from: null, to: null, weekday, dateLabel: `Every ${name[0].toUpperCase()}${name.slice(1)}` };
    }
    const month = shortWords ? monthOf(a) : null;
    if (month !== null) {
      const year = new Date(now.getFullYear(), month, 1) <= now ? now.getFullYear() : now.getFullYear() - 1;
      return wholeMonth(year, month);
    }
    const date = numericDate(a, now);
    return date ? oneDay(date) : null;
  }

  if (t.length === 2) {
    const [a, b] = t;
    if (a === 'last') {
      const weekday = weekdayOf(b, shortWords);
      if (weekday === null) return null;
      const daysBack = (today.getDay() - weekday + 7) % 7 || 7;
      return oneDay(addDays(today, -daysBack));
    }
    const monthFirst = monthOf(a);
    const year = yearOf(b);
    if (monthFirst !== null && year !== null) return wholeMonth(year, monthFirst);
    const month = monthFirst ?? monthOf(b);
    const day = dayOfMonth(monthFirst !== null ? b : a);
    if (day === null || month === null) return null;
    const date = latestDay(month, day, now);
    return date ? oneDay(date) : null;
  }

  if (t.length === 3) {
    const [a, b, c] = t;
    const year = yearOf(c, true);
    if (year === null) return null;
    const monthFirst = monthOf(a);
    const month = monthFirst ?? monthOf(b);
    const day = dayOfMonth(monthFirst !== null ? b : a);
    if (day === null || month === null) return null;
    const date = validDate(year, month, day);
    return date ? oneDay(date) : null;
  }

  return null;
}

/** "31 feb": a day number in front of a month that did not make a real date. */
function danglingDay(lower: string[]): boolean {
  return lower.length > 1 && monthOf(lower[lower.length - 1]) !== null && dayOfMonth(lower[lower.length - 2]) !== null;
}

function textPart(raw: string): Pick<SyncSearch, 'text' | 'exact'> {
  const quoted = /^"(.*)"$/s.exec(raw);
  const text = (quoted ? quoted[1] : raw).trim();
  return { text: text || null, exact: !!quoted && !!text };
}

/** Splits what was typed into a date filter and free text. A date is read from
 *  the start or the end of the query; the rest is text. Quotes switch date
 *  reading off: "may" searches for the word. */
export function parseSyncSearch(input: string, now: Date = new Date()): SyncSearch {
  const trimmed = input.trim();
  if (!trimmed) return EMPTY;

  if (/^".*"$/s.test(trimmed)) return { ...EMPTY, ...textPart(trimmed) };

  const tokens = trimmed.split(/\s+/);
  const lower = tokens.map((x) => x.toLowerCase());

  if (tokens.length <= MAX_DATE_TOKENS) {
    const whole = readDate(lower, now, 'whole');
    if (whole) return { ...EMPTY, ...whole };
  }

  for (let n = Math.min(MAX_DATE_TOKENS, tokens.length - 1); n >= 1; n--) {
    const tail = readDate(lower.slice(-n), now, 'tail');
    if (tail && !(n === 1 && danglingDay(lower))) {
      const rest = tokens.slice(0, -n);
      if (CONNECTORS.has(lower[rest.length - 1])) rest.pop();
      return { ...EMPTY, ...tail, ...textPart(rest.join(' ')) };
    }
    const head = readDate(lower.slice(0, n), now, 'head');
    if (head) return { ...EMPTY, ...head, ...textPart(tokens.slice(n).join(' ')) };
  }

  return { ...EMPTY, text: trimmed };
}

/** The text as the search function expects it: quotes mark one phrase,
 *  anything else is split into words that must all appear. */
export function searchTextParam(s: SyncSearch): string | null {
  if (s.text === null) return null;
  return s.exact ? `"${s.text}"` : s.text;
}

export function isEmptySearch(s: SyncSearch): boolean {
  return s.text === null && s.from === null && s.to === null && s.weekday === null;
}
