/** Estimated fund rows between detailed CAS statements, from the monthly CDSL
 *  statement. See PLAN-investments.md, "Phase 6 B2". Derived on every read and
 *  never stored: a newer CAS moves T past them and they fall away.
 */

import { toScaled, type AwaitingCas, type AwaitingReason, type LedgerTxn } from './investmentMath';

export interface CdslStatementRecord {
  importId: string;
  /** yyyy-MM-dd */
  periodStart: string;
  periodEnd: string;
}

export interface CdslHoldingRecord {
  importId: string;
  accountRef: string;
  isin: string;
  securityType: string;
  units: number | string;
}

export type MovementKind = 'settlement_credit' | 'redemption' | 'early_payin' | 'other';

const COSTED: ReadonlySet<MovementKind | null> = new Set(['settlement_credit', 'redemption', 'early_payin']);

export interface CdslMovementRecord {
  importId: string;
  accountRef: string;
  isin: string;
  rowOrdinal: number;
  /** yyyy-MM-dd */
  date: string;
  /** Credits positive, debits negative. */
  units: number | string;
  closingUnits: number | string;
  kind: MovementKind | null;
  nav: number | string | null;
  navDate: string | null;
}

export interface EstimateFund {
  assetId: string;
  isin: string;
  /** The fund's real ledger rows. */
  ledger: LedgerTxn[];
  /** Period end of the latest detailed CAS that covered this fund. */
  casAsOf: string | null;
}

export interface CdslEstimates {
  rows: LedgerTxn[];
  awaiting: Map<string, AwaitingCas>;
}

const UNITS = 8;
const NAV = 6;
const TOLERANCE = 100_000n;
/** Allotment and credit can sit a few business days either side of the CAS date. */
const WINDOW_BUSINESS_DAYS = 3;
const FOLIO_SECTION = 'folios';
export const CDSL_ACCOUNT = 'cdsl';

const abs = (v: bigint) => (v < 0n ? -v : v);
const close = (a: bigint, b: bigint) => abs(a - b) <= TOLERANCE;
const unitsOf = (v: number | string | null | undefined) => toScaled(v, UNITS);
const decimal = (scaled: bigint, places: number) => {
  const sign = scaled < 0n ? '-' : '';
  const digits = abs(scaled).toString().padStart(places + 1, '0');
  return `${sign}${digits.slice(0, -places)}.${digits.slice(-places)}`;
};

function businessDays(date: string, count: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  const step = count < 0 ? -1 : 1;
  for (let left = Math.abs(count); left > 0; ) {
    d.setUTCDate(d.getUTCDate() + step);
    const weekday = d.getUTCDay();
    if (weekday !== 0 && weekday !== 6) left -= 1;
  }
  return d.toISOString().slice(0, 10);
}

/** Paise of units x NAV, rounded half away from zero. */
function costOf(units: bigint, nav: number | string): string {
  const product = abs(units) * toScaled(nav, NAV);
  const divisor = 10n ** BigInt(UNITS + NAV - 2);
  return decimal((product + divisor / 2n) / divisor, 2);
}

/** The statements to read, newest first: each link is the latest statement ending before the
 *  previous one starts, the shortest when several end that day. */
function previousOf(statements: CdslStatementRecord[], current: CdslStatementRecord): CdslStatementRecord | null {
  let best: CdslStatementRecord | null = null;
  for (const s of statements) {
    if (s.periodEnd >= current.periodStart) continue;
    if (!best || s.periodEnd > best.periodEnd || (s.periodEnd === best.periodEnd && s.periodStart > best.periodStart)) best = s;
  }
  return best;
}

interface Statement {
  record: CdslStatementRecord;
  /** Demat closing units per account, from the holdings list. */
  closing: Map<string, bigint>;
  /** This ISIN's demat rows by date, then printed order. */
  rows: CdslMovementRecord[];
}

/** Units per account before the statement's first row: the first row's balance before it,
 *  else the closing (an account with no rows did not move). */
function openings(s: Statement): Map<string, bigint> {
  const out = new Map(s.closing);
  const seen = new Set<string>();
  for (const r of s.rows) {
    if (seen.has(r.accountRef)) continue;
    seen.add(r.accountRef);
    out.set(r.accountRef, unitsOf(r.closingUnits) - unitsOf(r.units));
  }
  return out;
}

const total = (m: Map<string, bigint>) => [...m.values()].reduce((a, b) => a + b, 0n);

function sameBalances(a: Map<string, bigint>, b: Map<string, bigint>): boolean {
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    if (!close(a.get(key) ?? 0n, b.get(key) ?? 0n)) return false;
  }
  return true;
}

type FundResult =
  | { kind: 'none' }
  | { kind: 'rows'; rows: LedgerTxn[] }
  | { kind: 'awaiting'; awaiting: AwaitingCas };

function estimateFund(
  fund: EstimateFund,
  statements: CdslStatementRecord[],
  latest: CdslStatementRecord,
  holdingsByImport: Map<string, CdslHoldingRecord[]>,
  movementsByImport: Map<string, CdslMovementRecord[]>,
  latestCasEnd: string,
): FundResult {
  const T = fund.casAsOf ?? latestCasEnd;
  const M = latest.periodEnd;
  if (M <= T) return { kind: 'none' };

  const load = (record: CdslStatementRecord): Statement => {
    const closing = new Map<string, bigint>();
    for (const h of holdingsByImport.get(record.importId) ?? []) {
      if (h.isin !== fund.isin || h.accountRef === FOLIO_SECTION) continue;
      closing.set(h.accountRef, (closing.get(h.accountRef) ?? 0n) + unitsOf(h.units));
    }
    const rows = (movementsByImport.get(record.importId) ?? [])
      .filter((m) => m.isin === fund.isin && m.accountRef !== FOLIO_SECTION)
      .sort((a, b) => a.date.localeCompare(b.date) || a.rowOrdinal - b.rowOrdinal);
    return { record, closing, rows };
  };

  const folioUnits = (holdingsByImport.get(latest.importId) ?? []).some(
    (h) => h.isin === fund.isin && h.accountRef === FOLIO_SECTION && unitsOf(h.units) > TOLERANCE,
  );
  if (folioUnits) return { kind: 'none' };

  const chain: Statement[] = [load(latest)];
  const reachBack = businessDays(T, -WINDOW_BUSINESS_DAYS);
  while (chain[0].record.periodStart > reachBack) {
    const prev = previousOf(statements, chain[0].record);
    if (!prev) break;
    const loaded = load(prev);
    if (!sameBalances(loaded.closing, openings(chain[0]))) break;
    chain.unshift(loaded);
  }
  if (chain.every((s) => s.rows.length === 0 && s.closing.size === 0)) return { kind: 'none' };

  const rows = chain.flatMap((s) => s.rows);
  const balances = [total(openings(chain[0]))];
  for (const r of rows) balances.push(balances[balances.length - 1] + unitsOf(r.units));
  const C = total(chain[chain.length - 1].closing);
  if (!close(balances[balances.length - 1], C)) return { kind: 'none' };

  const L = fund.ledger.reduce((sum, t) => sum + unitsOf(t.units), 0n);
  const latestBefore = businessDays(T, WINDOW_BUSINESS_DAYS);
  let cut = -1;
  for (let k = rows.length; k >= 0; k--) {
    if (!close(balances[k], L)) continue;
    if (rows.slice(k).some((r) => r.date < reachBack)) continue;
    if (rows.slice(0, k).some((r) => r.date > latestBefore)) continue;
    cut = k;
    break;
  }
  if (cut < 0) return { kind: 'none' };
  const pending = rows.slice(cut);
  if (pending.length === 0) return { kind: 'none' };

  const awaiting = (reason: AwaitingReason): FundResult => ({
    kind: 'awaiting',
    awaiting: { reason, casUnits: Number(L) / 1e8, casAsOf: T, cdslUnits: Number(C) / 1e8, cdslAsOf: M },
  });
  if (pending.some((r) => !COSTED.has(r.kind))) return awaiting('other_movement');
  if (pending.some((r) => r.nav === null || r.navDate === null)) return awaiting('no_nav');

  const unitsByFolio = new Map<string, bigint>();
  for (const t of fund.ledger) unitsByFolio.set(t.accountRef, (unitsByFolio.get(t.accountRef) ?? 0n) + unitsOf(t.units));
  const live = [...unitsByFolio].filter(([, u]) => u > TOLERANCE).map(([folio]) => folio);
  const hasDebit = pending.some((r) => r.kind !== 'settlement_credit');
  if (live.length > 1 && hasDebit) return awaiting('several_folios');
  const account = live.length === 1 ? live[0] : unitsByFolio.size === 1 ? [...unitsByFolio.keys()][0] : CDSL_ACCOUNT;

  return {
    kind: 'rows',
    rows: pending.map((r) => {
      const units = unitsOf(r.units);
      const amount = costOf(units, r.nav!);
      const buy = r.kind === 'settlement_credit';
      return {
        id: `est:${r.importId}:${r.accountRef}:${r.rowOrdinal}`,
        assetId: fund.assetId,
        accountRef: account,
        date: buy || r.kind === 'early_payin' ? r.navDate! : r.date,
        type: buy ? 'buy' : 'sell',
        units: decimal(units, UNITS),
        price: r.nav,
        amount: buy ? amount : `-${amount}`,
        estimated: { creditDate: r.date, navDate: r.navDate! },
      } satisfies LedgerTxn;
    }),
  };
}

/** Estimated rows for every fund CDSL shows moving since its latest CAS, and the funds whose
 *  moves cannot be costed. Funds CDSL cannot be matched against are left as the CAS has them. */
export function cdslEstimates(input: {
  statements: CdslStatementRecord[];
  holdings: CdslHoldingRecord[];
  movements: CdslMovementRecord[];
  funds: EstimateFund[];
  /** Period end of the latest detailed CAS of any fund; T for a fund no CAS has covered. */
  latestCasEnd: string | null;
}): CdslEstimates {
  const out: CdslEstimates = { rows: [], awaiting: new Map() };
  if (input.statements.length === 0 || input.latestCasEnd === null) return out;
  const latest = input.statements.reduce((best, s) =>
    s.periodEnd > best.periodEnd || (s.periodEnd === best.periodEnd && s.periodStart > best.periodStart) ? s : best,
  );
  const holdingsByImport = new Map<string, CdslHoldingRecord[]>();
  for (const h of input.holdings) {
    if (h.securityType !== 'mutual_fund') continue;
    holdingsByImport.set(h.importId, [...(holdingsByImport.get(h.importId) ?? []), h]);
  }
  const movementsByImport = new Map<string, CdslMovementRecord[]>();
  for (const m of input.movements) movementsByImport.set(m.importId, [...(movementsByImport.get(m.importId) ?? []), m]);

  for (const fund of input.funds) {
    const r = estimateFund(fund, input.statements, latest, holdingsByImport, movementsByImport, input.latestCasEnd);
    if (r.kind === 'rows') out.rows.push(...r.rows);
    else if (r.kind === 'awaiting') out.awaiting.set(fund.assetId, r.awaiting);
  }
  return out;
}
