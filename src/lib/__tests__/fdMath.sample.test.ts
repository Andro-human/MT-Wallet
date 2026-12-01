import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fdFigures, parseFdTerms } from '../fdMath';

/** Real deposit advices live outside the repo; this suite skips without them. */
const EXPECTED = resolve(__dirname, '../../../../investment-samples/expected.json');

interface SampleFd {
  start_date: string;
  maturity_date: string;
  rate: number;
  interest: string;
  frequency?: string;
  day_basis?: string;
  principal: number;
  /** As printed on the bank's advice or calculator. */
  maturity_amount: number;
}

const samples: SampleFd[] = existsSync(EXPECTED)
  ? ((JSON.parse(readFileSync(EXPECTED, 'utf8')).fixedDeposits as SampleFd[] | undefined) ?? [])
  : [];

describe.skipIf(samples.length === 0)("the owner's deposits match the bank's figures", () => {
  it.each(samples.map((s, i) => [i + 1, s] as const))('deposit %i is within a rupee of the advice', (_n, s) => {
    const terms = parseFdTerms(s);
    expect(terms).not.toBeNull();
    const figures = fdFigures(s.principal, terms!, s.maturity_date);
    expect(Math.abs(figures.maturityAmount - s.maturity_amount)).toBeLessThanOrEqual(1);
  });
});
