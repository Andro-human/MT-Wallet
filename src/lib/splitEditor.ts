import { formatINR } from '@/lib/formatCurrency';
import { apportion, toPaise, type PartsByTxn, type SplitPart } from '@/lib/splitMath';

/** Both limits are enforced again by set_transaction_parts. */
export const MAX_PARTS = 20;
export const MAX_LABEL = 80;

const LEADING_TAG = /^\s*#\S+\s*\|\s*/;
const QUANTITY = /^\d+\s*x\s+/i;
const NUMBER_ONLY = /^[₹\s\d.,]*$/;
const OPENERS = '([{';
const CLOSERS = ')]}';
const isDigit = (ch: string | undefined) => ch !== undefined && ch >= '0' && ch <= '9';

const clip = (text: string) => Array.from(text).slice(0, MAX_LABEL).join('').trim();

/** Postgres counts characters, not UTF-16 units. */
export const labelLength = (label: string) => Array.from(label.trim()).length;

/** The things a note lists, as part labels. Only `+` and `,` separate items:
 *  "with" and "and" are mostly "dinner with a friend". A separator between two
 *  digits ("1+1 pizza", "1,200") or inside brackets is part of the item. */
export function noteParts(note: string | null | undefined): string[] {
  const text = (note ?? '').replace(LEADING_TAG, '');
  const pieces: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (OPENERS.includes(ch)) depth += 1;
    else if (CLOSERS.includes(ch)) depth = Math.max(0, depth - 1);
    else if ((ch === '+' || ch === ',') && depth === 0 && !(isDigit(text[i - 1]) && isDigit(text[i + 1]))) {
      pieces.push(text.slice(start, i));
      start = i + 1;
    }
  }
  pieces.push(text.slice(start));

  return pieces
    .map((piece) => piece.trim().replace(QUANTITY, '').trim())
    .filter((piece) => piece && !NUMBER_ONLY.test(piece))
    .map(clip)
    .slice(0, MAX_PARTS);
}

export interface DraftPart {
  label: string;
  categoryId: string | null;
  /** As typed. Blank means "share what is left". */
  amount: string;
}

const AMOUNT = /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/;

/** Paise for a typed amount, null for a blank one, NaN for anything that is not
 *  an amount above zero with at most two decimals. */
export function parsePaise(input: string): number | null {
  const text = input.replace(/[,\s₹]/g, '');
  if (!text) return null;
  if (!AMOUNT.test(text)) return NaN;
  const paise = toPaise(text);
  return paise > 0 && Number.isSafeInteger(paise) ? paise : NaN;
}

/** Entered amounts are kept and the blank ones share the rest equally, spare
 *  paise to the earliest blank part. Null when a blank part would get nothing. */
export function resolveAmounts(totalPaise: number, entered: (number | null)[]): number[] | null {
  const blanks = entered.flatMap((paise, i) => (paise === null ? [i] : []));
  const used = entered.reduce<number>((sum, paise) => sum + (paise ?? 0), 0);
  if (blanks.length === 0) return entered as number[];
  const left = totalPaise - used;
  if (left < blanks.length) return null;
  const shares = apportion(left, blanks.map(() => 1));
  const out = entered.map((paise) => paise ?? 0);
  blanks.forEach((row, i) => (out[row] = shares[i]));
  return out;
}

/** The amounts scaled in proportion so they add up to the total exactly. Null
 *  when a part would come out at zero. */
export function fitToTotal(totalPaise: number, amounts: number[]): number[] | null {
  if (totalPaise <= 0 || amounts.some((a) => a <= 0)) return null;
  const fitted = apportion(totalPaise, amounts);
  return fitted.every((paise) => paise > 0) ? fitted : null;
}

export type SplitProblem =
  | { kind: 'too_few' }
  | { kind: 'too_many' }
  | { kind: 'amount'; rows: number[] }
  | { kind: 'label'; rows: number[] }
  | { kind: 'no_room'; left: number; blankCount: number }
  | { kind: 'mismatch'; difference: number; fitted: number[] | null };

export interface SplitCheck {
  /** Paise each row would be saved with; null until the amounts can be worked out. */
  amounts: number[] | null;
  entered: number;
  blankCount: number;
  /** Paise left for the blank parts. */
  left: number;
  problem: SplitProblem | null;
}

/** Everything the editor needs to know about its rows: what each is worth, and
 *  the one thing stopping a save, if any. All money in paise. */
export function checkSplit(totalPaise: number, rows: DraftPart[]): SplitCheck {
  const parsed = rows.map((r) => parsePaise(r.amount));
  const invalid = parsed.flatMap((paise, i) => (Number.isNaN(paise) ? [i] : []));
  const valid = parsed.map((paise) => (Number.isNaN(paise) ? null : paise));
  const entered = valid.reduce<number>((sum, paise) => sum + (paise ?? 0), 0);
  const blankCount = parsed.filter((paise) => paise === null).length;
  const left = totalPaise - entered;
  const base = { entered, blankCount, left };

  if (invalid.length) return { ...base, amounts: null, problem: { kind: 'amount', rows: invalid } };

  const unlabelled = rows.flatMap((r, i) => (labelLength(r.label) < 1 || labelLength(r.label) > MAX_LABEL ? [i] : []));
  const amounts = resolveAmounts(totalPaise, valid);

  let problem: SplitProblem | null = null;
  if (rows.length < 2) problem = { kind: 'too_few' };
  else if (rows.length > MAX_PARTS) problem = { kind: 'too_many' };
  else if (!amounts) problem = { kind: 'no_room', left, blankCount };
  else if (blankCount === 0 && entered !== totalPaise) {
    problem = { kind: 'mismatch', difference: entered - totalPaise, fitted: fitToTotal(totalPaise, valid as number[]) };
  } else if (unlabelled.length) problem = { kind: 'label', rows: unlabelled };

  return { ...base, amounts, problem };
}

const rupees = (paise: number) => formatINR(paise / 100, true);

export function problemMessage(problem: SplitProblem, totalPaise: number): string {
  switch (problem.kind) {
    case 'too_few':
      return 'A split needs at least two parts.';
    case 'too_many':
      return `A split can have at most ${MAX_PARTS} parts.`;
    case 'amount':
      return 'An amount has to be above ₹0, with at most two decimals.';
    case 'label':
      return 'Every part needs a name.';
    case 'no_room': {
      const blank = problem.blankCount === 1 ? 'the blank part' : 'a blank part';
      if (problem.left < 0) {
        return `The amounts entered are ${rupees(-problem.left)} over the total. Lower an amount or remove ${blank}.`;
      }
      if (problem.left === 0) {
        return `The amounts entered use up the whole ${rupees(totalPaise)}. Lower an amount or remove ${blank}.`;
      }
      return `Only ${rupees(problem.left)} is left for ${problem.blankCount} blank parts. Lower an amount or remove ${blank}.`;
    }
    case 'mismatch': {
      const by = rupees(Math.abs(problem.difference));
      const side = problem.difference > 0 ? 'more' : 'less';
      const fit = problem.fitted ? '' : ' Fitting them would leave a part at ₹0.';
      return `The amounts add up to ${rupees(totalPaise + problem.difference)}, ${by} ${side} than the transaction.${fit}`;
    }
  }
}

/** "₹840.00 total · ₹60.00 entered · ₹780.00 shared equally by 2 parts" */
export function footerLine(totalPaise: number, check: SplitCheck): string {
  const bits = [`${rupees(totalPaise)} total`];
  if (check.entered > 0) bits.push(`${rupees(check.entered)} entered`);
  if (check.blankCount === 1 && check.left > 0) bits.push(`${rupees(check.left)} to the blank part`);
  if (check.blankCount > 1 && check.left >= check.blankCount) {
    bits.push(`${rupees(check.left)} shared equally by ${check.blankCount} parts`);
  }
  return bits.join(' · ');
}

const paiseText = (paise: number) => String(paise / 100);

const labelKey = (label: string) => label.trim().toLowerCase();

/** The category each label was last given in any saved split. */
export function categoriesByLabel(partsByTxn: PartsByTxn): Map<string, string> {
  const latest = new Map<string, { at: string; categoryId: string }>();
  for (const parts of Object.values(partsByTxn)) {
    for (const p of parts) {
      if (!p.category_id) continue;
      const key = labelKey(p.label);
      const at = p.created_at ?? '';
      const seen = latest.get(key);
      if (!seen || at > seen.at) latest.set(key, { at, categoryId: p.category_id });
    }
  }
  return new Map([...latest].map(([key, v]) => [key, v.categoryId]));
}

/** The rows the editor opens with: the saved split when there is one, else the
 *  items the note lists, else two rows with the note on the first. A part the
 *  app worked out opens blank, so it goes on sharing what is left. */
export function initialRows(input: {
  note: string | null | undefined;
  categoryId: string | null;
  saved: SplitPart[] | undefined;
  remembered: Map<string, string>;
}): DraftPart[] {
  const { note, categoryId, saved, remembered } = input;
  if (saved && saved.length > 0) {
    return [...saved]
      .sort((a, b) => a.position - b.position)
      .map((p) => ({
        label: p.label,
        categoryId: p.category_id,
        amount: p.amount_entered ? paiseText(toPaise(p.amount)) : '',
      }));
  }
  const row = (label: string): DraftPart => ({
    label,
    categoryId: remembered.get(labelKey(label)) ?? categoryId,
    amount: '',
  });
  const items = noteParts(note);
  if (items.length >= 2) return items.map(row);
  return [row(items[0] ?? clip((note ?? '').replace(LEADING_TAG, ''))), row('')];
}

export interface PartPayload {
  label: string;
  category_id: string | null;
  /** A string so the database reads the exact two-decimal figure. */
  amount: string;
  amount_entered: boolean;
}

export function toPayload(rows: DraftPart[], amounts: number[]): PartPayload[] {
  return rows.map((r, i) => ({
    label: r.label.trim(),
    category_id: r.categoryId,
    amount: (amounts[i] / 100).toFixed(2),
    amount_entered: parsePaise(r.amount) !== null,
  }));
}
