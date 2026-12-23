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
  /** Start of a time-of-day window, in minutes after local midnight, inclusive. */
  timeFrom: number | null;
  /** End of the window, exclusive. Smaller than timeFrom when the window crosses midnight. */
  timeTo: number | null;
  timeLabel: string | null;
}

type DatePart = Pick<SyncSearch, 'from' | 'to' | 'weekday' | 'dateLabel'>;
type TimePart = Pick<SyncSearch, 'timeFrom' | 'timeTo' | 'timeLabel'>;

interface Taken {
  part: DatePart;
  rest: string[];
}

const EMPTY: SyncSearch = {
  text: null, exact: false, from: null, to: null, weekday: null, dateLabel: null,
  timeFrom: null, timeTo: null, timeLabel: null,
};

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
const CONNECTORS = new Set(['on', 'in', 'from', 'at', 'between']);
// In front of a single time: "after 9pm" runs to midnight, "before 9am" runs from it.
const OPEN_ENDED = new Map(Object.entries({
  after: 'from', since: 'from', before: 'until', till: 'until', until: 'until',
}));
const MAX_DATE_TOKENS = 4;
const MAX_TIME_TOKENS = 5;
const DAY_MINUTES = 24 * 60;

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

/** Reads these tokens as exactly one date expression, or returns null.
 *  `shortWords` lets a bare "sun" or "may" count as a date. `before` is the
 *  token in front of them, when there is one. */
function readDate(tokens: string[], now: Date, shortWords: boolean, before?: string): DatePart | null {
  const t = tokens.map((x) => x.replace(/,$/, ''));
  // "31 feb": a day number in front of a month that did not make a real date.
  if (t.length === 1 && before !== undefined && monthOf(t[0]) !== null && dayOfMonth(before) !== null) return null;
  const today = startOfDay(now);

  if (t.length > 1 && weekdayOf(t[0], true) !== null) {
    const rest = readDate(t.slice(1), now, shortWords);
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

interface Clock {
  hour: number;
  minute: number;
  separator: string | undefined;
  meridiem: 'am' | 'pm' | undefined;
}

const CLOCK = String.raw`(\d{1,2})(?:([:.])(\d{2}))?\s?(am|pm)?`;
const ONE_TIME = new RegExp(`^${CLOCK}$`);
const TIME_RANGE = new RegExp(`^${CLOCK}\\s?(?:-|\u2013|\u2014|to|and|till|until)\\s?${CLOCK}$`);

function clockAt(m: RegExpExecArray, i: number): Clock | null {
  const clock: Clock = {
    hour: Number(m[i]),
    minute: m[i + 2] === undefined ? 0 : Number(m[i + 2]),
    separator: m[i + 1],
    meridiem: m[i + 3] as Clock['meridiem'],
  };
  if (clock.minute > 59) return null;
  if (clock.meridiem ? clock.hour < 1 || clock.hour > 12 : clock.hour > 23) return null;
  return clock;
}

function minutesOf(c: Clock, meridiem: Clock['meridiem']): number {
  if (!meridiem) return c.hour * 60 + c.minute;
  return (c.hour % 12) * 60 + c.minute + (meridiem === 'pm' ? 12 * 60 : 0);
}

/** A clock that says which half of the day it means: "9pm", "9.30pm", "21:30".
 *  A bare number or "10.30" does not, and is left for dates and amounts. */
function standalone(c: Clock): number | null {
  if (c.meridiem) return minutesOf(c, c.meridiem);
  return c.separator === ':' ? minutesOf(c, undefined) : null;
}

/** One end of a range that has no am/pm of its own takes it from the other end:
 *  "9-11pm" is 9pm to 11pm. When that puts the ends the wrong way round it takes
 *  the opposite half of the day: "11-1pm" starts at 11am, "9am-5" ends at 5pm. */
function borrowed(c: Clock, other: Clock, isStart: boolean): number | null {
  if (c.meridiem || !other.meridiem || c.hour < 1 || c.hour > 12) return standalone(c);
  const fixed = minutesOf(other, other.meridiem);
  const same = minutesOf(c, other.meridiem);
  if (isStart ? same < fixed : same > fixed) return same;
  return minutesOf(c, other.meridiem === 'pm' ? 'am' : 'pm');
}

function clockLabel(minutes: number): string {
  return format(new Date(2000, 0, 1, 0, minutes), minutes % 60 ? 'h:mm a' : 'h a');
}

function timeWindow(start: number, end: number): TimePart {
  const timeFrom = start % DAY_MINUTES;
  const timeTo = end % DAY_MINUTES;
  return { timeFrom, timeTo, timeLabel: `${clockLabel(timeFrom)} \u2013 ${clockLabel(timeTo)}` };
}

/** Reads these tokens as one time of day or one range of times, in minutes
 *  after midnight, or returns null. `end` is null for a single time. */
function readTime(tokens: string[]): { start: number; end: number | null } | null {
  const typed = tokens.map((x) => x.replace(/,$/, '')).join(' ');

  const range = TIME_RANGE.exec(typed);
  if (range) {
    const a = clockAt(range, 1);
    const b = clockAt(range, 5);
    if (!a || !b) return null;
    const start = borrowed(a, b, true);
    const end = borrowed(b, a, false);
    if (start === null || end === null) return null;
    return { start, end: end === start ? null : end };
  }

  const one = ONE_TIME.exec(typed);
  const clock = one && clockAt(one, 1);
  const start = clock ? standalone(clock) : null;
  return start === null ? null : { start, end: null };
}

/** The first time in the tokens, longest reading first. */
function findTime(tokens: string[]): { start: number; end: number | null; at: number; length: number } | null {
  const lower = tokens.map((x) => x.toLowerCase());
  for (let n = Math.min(MAX_TIME_TOKENS, tokens.length); n >= 1; n--) {
    for (let at = 0; at + n <= tokens.length; at++) {
      const time = readTime(lower.slice(at, at + n));
      if (time) return { ...time, at, length: n };
    }
  }
  return null;
}

function withoutTrailingConnector(tokens: string[]): string[] {
  const last = tokens[tokens.length - 1]?.toLowerCase();
  return last !== undefined && CONNECTORS.has(last) ? tokens.slice(0, -1) : tokens;
}

function dateAtEnd(tokens: string[], n: number, now: Date): Taken | null {
  const lower = tokens.map((x) => x.toLowerCase());
  const part = readDate(lower.slice(-n), now, true, lower[lower.length - n - 1]);
  return part && { part, rest: withoutTrailingConnector(tokens.slice(0, -n)) };
}

function dateAtStart(tokens: string[], n: number, shortWords: boolean, now: Date): Taken | null {
  const part = readDate(tokens.slice(0, n).map((x) => x.toLowerCase()), now, shortWords);
  return part && { part, rest: tokens.slice(n) };
}

function longest(tokens: string[], take: (n: number) => Taken | null): Taken | null {
  for (let n = Math.min(MAX_DATE_TOKENS, tokens.length); n >= 1; n--) {
    const taken = take(n);
    if (taken) return taken;
  }
  return null;
}

/** A date at the end or the start of a query with no time in it. A bare short
 *  word is not a date at the very start, where it usually begins a name:
 *  "sun pharma", "jan dhan". */
function dateAtEitherEnd(tokens: string[], now: Date): Taken | null {
  return longest(tokens, (n) =>
    dateAtEnd(tokens, n, now) ?? (n < tokens.length ? dateAtStart(tokens, n, false, now) : null));
}

/** A date in a query that has a time in it: `left` and `right` are the tokens
 *  either side of the time. Next to the time a bare short word is a date even
 *  at the start: "mon 9pm swiggy". */
function dateBesideTime(left: string[], right: string[], now: Date): Taken | null {
  const beforeTime = longest(left, (n) => dateAtEnd(left, n, now));
  if (beforeTime) return { part: beforeTime.part, rest: [...beforeTime.rest, ...right] };

  const joined = right.length > 1 && CONNECTORS.has(right[0].toLowerCase()) ? right.slice(1) : right;
  const afterTime = longest(joined, (n) => dateAtStart(joined, n, true, now));
  if (afterTime) return { part: afterTime.part, rest: [...left, ...afterTime.rest] };

  const atStart = longest(left, (n) => dateAtStart(left, n, false, now));
  if (atStart) return { part: atStart.part, rest: [...atStart.rest, ...right] };

  const atEnd = longest(right, (n) => dateAtEnd(right, n, now));
  return atEnd && { part: atEnd.part, rest: [...left, ...atEnd.rest] };
}

function textPart(raw: string): Pick<SyncSearch, 'text' | 'exact'> {
  const quoted = /^"(.*)"$/s.exec(raw);
  const text = (quoted ? quoted[1] : raw).trim();
  return { text: text || null, exact: !!quoted && !!text };
}

/** Splits what was typed into a date filter, a time-of-day filter and free
 *  text. Quotes switch date and time reading off: "may" searches for the word. */
export function parseSyncSearch(input: string, now: Date = new Date()): SyncSearch {
  const trimmed = input.trim();
  if (!trimmed) return EMPTY;

  if (/^".*"$/s.test(trimmed)) return { ...EMPTY, ...textPart(trimmed) };

  const tokens = trimmed.split(/\s+/);

  // The time is looked for first: in "21 dec 10 pm" the 10 is an hour, not the year 2010.
  const time = findTime(tokens);
  if (!time) {
    const dated = dateAtEitherEnd(tokens, now);
    return { ...EMPTY, ...dated?.part, ...textPart((dated?.rest ?? tokens).join(' ')) };
  }

  const beforeTime = tokens.slice(0, time.at);
  const right = tokens.slice(time.at + time.length);
  const lead = beforeTime[beforeTime.length - 1]?.toLowerCase();
  const openEnded = time.end === null && lead !== undefined ? OPEN_ENDED.get(lead) : undefined;
  const left = openEnded ? withoutTrailingConnector(beforeTime.slice(0, -1)) : withoutTrailingConnector(beforeTime);

  // An hour means the whole hour. A time with minutes means the ten minutes
  // from it, since a run rarely starts on the minute someone remembers.
  const window =
    time.end !== null ? timeWindow(time.start, time.end)
    : openEnded === 'from' ? timeWindow(time.start, DAY_MINUTES)
    : openEnded === 'until' ? timeWindow(0, time.start)
    : timeWindow(time.start, time.start + (time.start % 60 === 0 ? 60 : 10));

  const dated = dateBesideTime(left, right, now);
  const rest = dated?.rest ?? [...left, ...right];
  return { ...EMPTY, ...dated?.part, ...window, ...textPart(rest.join(' ')) };
}

/** Arguments for the search_sync_runs database function. Quotes around the text
 *  mark one phrase; other text is split into words that must all appear. The
 *  time window is left out unless set, so that every other search still works
 *  against a database whose function does not take one yet. */
export function syncSearchArgs(s: SyncSearch, timeZone: string) {
  return {
    p_text: s.text === null ? null : s.exact ? `"${s.text}"` : s.text,
    p_from: s.from?.toISOString() ?? null,
    p_to: s.to?.toISOString() ?? null,
    p_weekday: s.weekday,
    p_tz: timeZone,
    ...(s.timeFrom !== null && s.timeTo !== null ? { p_time_from: s.timeFrom, p_time_to: s.timeTo } : {}),
  };
}

export function isEmptySearch(s: SyncSearch): boolean {
  return s.text === null && s.from === null && s.to === null && s.weekday === null && s.timeFrom === null;
}
