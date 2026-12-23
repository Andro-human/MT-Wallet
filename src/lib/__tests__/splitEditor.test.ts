import { describe, it, expect } from 'vitest';
import {
  MAX_PARTS,
  categoriesByLabel,
  checkSplit,
  fitToTotal,
  footerLine,
  initialRows,
  noteParts,
  parsePaise,
  problemMessage,
  resolveAmounts,
  toPayload,
  type DraftPart,
} from '@/lib/splitEditor';
import type { TransactionPart } from '@/lib/splitMath';

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

describe('noteParts', () => {
  it.each<[string, string[]]>([
    ['milk + chips + detergent', ['milk', 'chips', 'detergent']],
    ['bread, paneer, masala ', ['bread', 'paneer', 'masala']],
    ['bread, chips + more', ['bread', 'chips', 'more']],
    ['chicken+ naan', ['chicken', 'naan']],
    ['#Online | bread + ice cream', ['bread', 'ice cream']],
    ['2x burger + 1 sandwich', ['burger', '1 sandwich']],
    ['paneer + 4x rasmalai', ['paneer', 'rasmalai']],
    ['pizza (good) + garlic bread (bad)', ['pizza (good)', 'garlic bread (bad)']],
    ['takeaway (chilli chicken + noodles), aloo chole', ['takeaway (chilli chicken + noodles)', 'aloo chole']],
    ['toll 150, extra km 80', ['toll 150', 'extra km 80']],
    ['tissue paper, ice cream, chips,', ['tissue paper', 'ice cream', 'chips']],
    ['noodles + momos\n', ['noodles', 'momos']],
  ])('%s', (note, items) => {
    expect(noteParts(note)).toEqual(items);
  });

  it.each<[string, string[]]>([
    ['1+1 pizza', ['1+1 pizza']],
    ['laptop 1,20,000', ['laptop 1,20,000']],
    ['dinner (sandwich+wrap)', ['dinner (sandwich+wrap)']],
    ['vending machine (chips, 2x shakes)', ['vending machine (chips, 2x shakes)']],
    ['dinner with a friend', ['dinner with a friend']],
    ['mic and ketchup', ['mic and ketchup']],
    ['120.50 + 99.25 (wallet load)', ['99.25 (wallet load)']],
    ['milk + 50', ['milk']],
    ['2xl shirt', ['2xl shirt']],
    ['', []],
    ['#Online | ', []],
  ])('does not split %s', (note, items) => {
    expect(noteParts(note)).toEqual(items);
  });

  it('reads nothing from a missing note', () => {
    expect(noteParts(null)).toEqual([]);
    expect(noteParts(undefined)).toEqual([]);
  });

  it('keeps at most 20 items of at most 80 characters', () => {
    const many = Array.from({ length: 30 }, (_, i) => `item ${String.fromCharCode(97 + (i % 26))}`).join(' + ');
    expect(noteParts(many)).toHaveLength(MAX_PARTS);
    const [long] = noteParts(`${'x'.repeat(200)} + y`);
    expect(long).toHaveLength(80);
  });

  it('cuts by character, so an emoji is never halved', () => {
    const [label] = noteParts(`${'🍕'.repeat(100)} + y`);
    expect(Array.from(label)).toHaveLength(80);
    expect(label.endsWith('🍕')).toBe(true);
  });

  it('survives an unclosed bracket', () => {
    expect(noteParts('milk (2 + bread')).toEqual(['milk (2 + bread']);
    expect(noteParts('milk) + bread')).toEqual(['milk)', 'bread']);
  });
});

describe('parsePaise', () => {
  it.each<[string, number | null]>([
    ['', null],
    ['   ', null],
    ['60', 6000],
    ['59.5', 5950],
    ['0.01', 1],
    ['.5', 50],
    ['12.', 1200],
    ['1,200', 120000],
    ['₹ 840.00', 84000],
    ['19.99', 1999],
  ])('%s', (input, paise) => {
    expect(parsePaise(input)).toBe(paise);
  });

  it.each(['0', '0.00', '-5', '1.234', 'abc', '1e3', '5 6x', '.'])('refuses %s', (input) => {
    expect(parsePaise(input)).toBeNaN();
  });

  it('refuses a figure too long to be exact, instead of passing on one that cannot be divided', () => {
    expect(parsePaise('9'.repeat(18))).toBeNaN();
    expect(parsePaise('9'.repeat(400))).toBeNaN();
    expect(parsePaise('9999999999.99')).toBe(999999999999);
  });
});

describe('resolveAmounts', () => {
  it('keeps entered amounts and shares the rest equally', () => {
    expect(resolveAmounts(84000, [null, 6000, null])).toEqual([39000, 6000, 39000]);
  });

  it('gives spare paise to the earliest blank parts', () => {
    expect(resolveAmounts(10000, [null, null, null])).toEqual([3334, 3333, 3333]);
    expect(resolveAmounts(10001, [null, 1, null, null])).toEqual([3334, 1, 3333, 3333]);
  });

  it('returns entered amounts untouched when nothing is blank, even if they miss the total', () => {
    expect(resolveAmounts(84000, [50000, 20000])).toEqual([50000, 20000]);
  });

  it('refuses when a blank part would get nothing', () => {
    expect(resolveAmounts(84000, [84000, null])).toBeNull();
    expect(resolveAmounts(84000, [90000, null])).toBeNull();
    expect(resolveAmounts(84000, [83999, null, null])).toBeNull();
    expect(resolveAmounts(84000, [83998, null, null])).toEqual([83998, 1, 1]);
  });

  it('always adds up to the total when it resolves', () => {
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let i = 0; i < 500; i++) {
      const total = 1 + Math.floor(next() * 500000);
      const rows = Array.from({ length: 2 + Math.floor(next() * 6) }, () =>
        next() < 0.5 ? null : 1 + Math.floor(next() * (total / 4)),
      );
      if (!rows.includes(null)) rows[0] = null;
      const out = resolveAmounts(total, rows);
      if (!out) continue;
      expect(sum(out)).toBe(total);
      expect(out.every((p) => p > 0)).toBe(true);
      rows.forEach((r, j) => r !== null && expect(out[j]).toBe(r));
    }
  });
});

describe('fitToTotal', () => {
  it('scales typed prices to the charged total', () => {
    expect(fitToTotal(84000, [50000, 20000, 10000])).toEqual([52500, 21000, 10500]);
    expect(fitToTotal(84000, [60000, 30000])).toEqual([56000, 28000]);
  });

  it('is exact to the paisa', () => {
    const fitted = fitToTotal(10000, [1, 1, 1])!;
    expect(fitted).toEqual([3334, 3333, 3333]);
    expect(sum(fitToTotal(99999, [12345, 67890, 11111])!)).toBe(99999);
  });

  it('refuses when a part would come out at zero', () => {
    expect(fitToTotal(1, [5000, 5000])).toBeNull();
    expect(fitToTotal(100, [1, 1000000])).toBeNull();
    expect(fitToTotal(0, [100, 100])).toBeNull();
    expect(fitToTotal(100, [0, 100])).toBeNull();
  });
});

const row = (label: string, amount = '', categoryId: string | null = 'cat-a'): DraftPart => ({ label, categoryId, amount });

describe('checkSplit', () => {
  it('passes rows whose blanks share what is left', () => {
    const check = checkSplit(84000, [row('milk'), row('chips', '60'), row('detergent')]);
    expect(check).toEqual({ amounts: [39000, 6000, 39000], entered: 6000, blankCount: 2, left: 78000, problem: null });
    expect(footerLine(84000, check)).toBe('₹840.00 total · ₹60.00 entered · ₹780.00 shared equally by 2 parts');
  });

  it('passes entered amounts that add up exactly', () => {
    const check = checkSplit(84000, [row('a', '520'), row('b', '60'), row('c', '260')]);
    expect(check.problem).toBeNull();
    expect(check.amounts).toEqual([52000, 6000, 26000]);
    expect(footerLine(84000, check)).toBe('₹840.00 total · ₹840.00 entered');
  });

  it('describes one blank part and no entered amounts', () => {
    expect(footerLine(84000, checkSplit(84000, [row('a', '800'), row('b')]))).toBe(
      '₹840.00 total · ₹800.00 entered · ₹40.00 to the blank part',
    );
    expect(footerLine(84000, checkSplit(84000, [row('a'), row('b')]))).toBe(
      '₹840.00 total · ₹840.00 shared equally by 2 parts',
    );
  });

  it('blocks entered amounts that leave a blank part nothing, and says by how much', () => {
    const over = checkSplit(84000, [row('a', '500'), row('b', '360'), row('c')]);
    expect(over.problem).toEqual({ kind: 'no_room', left: -2000, blankCount: 1 });
    expect(problemMessage(over.problem!, 84000)).toBe(
      'The amounts entered are ₹20.00 over the total. Lower an amount or remove the blank part.',
    );

    const exact = checkSplit(84000, [row('a', '840'), row('b'), row('c')]);
    expect(problemMessage(exact.problem!, 84000)).toBe(
      'The amounts entered use up the whole ₹840.00. Lower an amount or remove a blank part.',
    );

    const thin = checkSplit(84000, [row('a', '839.99'), row('b'), row('c')]);
    expect(problemMessage(thin.problem!, 84000)).toBe(
      'Only ₹0.01 is left for 2 blank parts. Lower an amount or remove a blank part.',
    );
  });

  it('blocks entered amounts that miss the total and offers the fitted amounts', () => {
    const under = checkSplit(84000, [row('a', '500'), row('b', '200'), row('c', '100')]);
    expect(under.problem).toEqual({ kind: 'mismatch', difference: -4000, fitted: [52500, 21000, 10500] });
    expect(problemMessage(under.problem!, 84000)).toBe(
      'The amounts add up to ₹800.00, ₹40.00 less than the transaction.',
    );

    const above = checkSplit(84000, [row('a', '600'), row('b', '300')]);
    expect(problemMessage(above.problem!, 84000)).toBe(
      'The amounts add up to ₹900.00, ₹60.00 more than the transaction.',
    );
  });

  it('says when fitting cannot work', () => {
    const check = checkSplit(1, [row('a', '50'), row('b', '50')]);
    expect(check.problem).toMatchObject({ kind: 'mismatch', fitted: null });
    expect(problemMessage(check.problem!, 1)).toContain('Fitting them would leave a part at ₹0.');
  });

  it('blocks an amount that is not one, before anything else', () => {
    const check = checkSplit(84000, [row('a', '0'), row('', 'abc'), row('c', '10.999')]);
    expect(check.problem).toEqual({ kind: 'amount', rows: [0, 1, 2] });
    expect(check.amounts).toBeNull();
  });

  it('blocks a part with no name or one too long, once the amounts are right', () => {
    expect(checkSplit(84000, [row('milk'), row('  ')]).problem).toEqual({ kind: 'label', rows: [1] });
    expect(checkSplit(84000, [row('milk'), row('x'.repeat(81))]).problem).toEqual({ kind: 'label', rows: [1] });
    expect(checkSplit(84000, [row('milk'), row(`  ${'x'.repeat(80)}  `)]).problem).toBeNull();
    expect(checkSplit(84000, [row('', '900'), row('b')]).problem).toMatchObject({ kind: 'no_room' });
  });

  it('needs two to twenty parts', () => {
    expect(checkSplit(84000, [row('only')]).problem).toEqual({ kind: 'too_few' });
    expect(checkSplit(84000, []).problem).toEqual({ kind: 'too_few' });
    const many = Array.from({ length: 21 }, (_, i) => row(`p${i}`));
    expect(checkSplit(84000, many).problem).toEqual({ kind: 'too_many' });
    expect(checkSplit(84000, many.slice(0, 20)).problem).toBeNull();
  });

  it('divides 100 rupees in three to the paisa', () => {
    const check = checkSplit(10000, [row('a'), row('b'), row('c')]);
    expect(check.amounts).toEqual([3334, 3333, 3333]);
  });
});

const saved = (over: Partial<TransactionPart>): TransactionPart => ({
  id: 'p',
  transaction_id: 't',
  position: 0,
  label: 'milk',
  category_id: 'cat-grocery',
  amount: 390,
  amount_entered: false,
  created_at: '2026-09-03T10:00:00Z',
  ...over,
});

describe('initialRows', () => {
  const none = new Map<string, string>();

  it('starts from the items the note lists, in the transaction category', () => {
    expect(initialRows({ note: 'milk + chips', categoryId: 'cat-grocery', saved: undefined, remembered: none })).toEqual([
      { label: 'milk', categoryId: 'cat-grocery', amount: '' },
      { label: 'chips', categoryId: 'cat-grocery', amount: '' },
    ]);
  });

  it('gives a label the category it was last split under', () => {
    const remembered = new Map([['chips', 'cat-food']]);
    const rows = initialRows({ note: 'milk + Chips ', categoryId: 'cat-grocery', saved: undefined, remembered });
    expect(rows.map((r) => r.categoryId)).toEqual(['cat-grocery', 'cat-food']);
  });

  it('starts with two rows when the note lists nothing', () => {
    expect(initialRows({ note: '#Online | weekly shop', categoryId: null, saved: undefined, remembered: none })).toEqual([
      { label: 'weekly shop', categoryId: null, amount: '' },
      { label: '', categoryId: null, amount: '' },
    ]);
    expect(initialRows({ note: null, categoryId: 'c', saved: undefined, remembered: none }).map((r) => r.label)).toEqual(['', '']);
  });

  it('reopens a saved split in order, with worked-out shares blank again', () => {
    const rows = initialRows({
      note: 'something else now',
      categoryId: 'cat-grocery',
      remembered: new Map([['milk', 'cat-other']]),
      saved: [
        saved({ position: 2, label: 'detergent', category_id: null }),
        saved({ position: 0 }),
        saved({ position: 1, label: 'chips', category_id: 'cat-food', amount: '59.50', amount_entered: true }),
      ],
    });
    expect(rows).toEqual([
      { label: 'milk', categoryId: 'cat-grocery', amount: '' },
      { label: 'chips', categoryId: 'cat-food', amount: '59.5' },
      { label: 'detergent', categoryId: null, amount: '' },
    ]);
  });
});

describe('categoriesByLabel', () => {
  it('remembers the most recent category for each label, ignoring case and uncategorised parts', () => {
    const map = categoriesByLabel({
      t1: [saved({ label: 'Chips', category_id: 'cat-old', created_at: '2026-08-01T00:00:00Z' })],
      t2: [
        saved({ label: 'chips ', category_id: 'cat-food', created_at: '2026-09-01T00:00:00Z' }),
        saved({ label: 'milk', category_id: null, created_at: '2026-09-01T00:00:00Z' }),
      ],
      t3: [saved({ label: 'chips', category_id: 'cat-older', created_at: '2026-07-01T00:00:00Z' })],
    });
    expect([...map]).toEqual([['chips', 'cat-food']]);
  });
});

describe('toPayload', () => {
  it('sends trimmed labels, exact two-decimal amounts and which were typed', () => {
    const rows = [row('  milk ', '', 'cat-grocery'), row('chips', '59.5', null), row('soap', ' ')];
    expect(toPayload(rows, [39025, 5950, 39025])).toEqual([
      { label: 'milk', category_id: 'cat-grocery', amount: '390.25', amount_entered: false },
      { label: 'chips', category_id: null, amount: '59.50', amount_entered: true },
      { label: 'soap', category_id: 'cat-a', amount: '390.25', amount_entered: false },
    ]);
  });
});
