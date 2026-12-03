/** Holdings derived from the asset ledger. See PLAN-investments.md, "Definitions".
 *
 *  Everything here is pure and nothing it returns is stored. Money is summed in
 *  integer paise and units in integers scaled by 1e8 (BigInt, because a cost
 *  times a unit count overflows 2^53); floats appear only at the edges and
 *  inside the XIRR solver, which produces a rate, not a sum.
 */

import { fdFigures, parseFdTerms, type FdFigures, type FdTerms } from './fdMath';

export type AssetTxnType =
  | 'buy'
  | 'sell'
  | 'switch_in'
  | 'switch_out'
  | 'dividend_payout'
  | 'dividend_reinvest'
  | 'tax'
  | 'reversal'
  | 'contribution'
  | 'interest'
  | 'fee'
  | 'fd_close'
  | 'withdrawal'
  | 'transfer_in'
  | 'transfer_out';

/** How an asset is valued.
 *  units: units x latest price (funds, stocks, crypto).
 *  fd: the deposit's terms, accrued to the valuation date.
 *  ledger: the sum of its ledger rows (EPF), or its latest balance entry when it has none.
 *  cash: its latest balance entry; counts toward net worth, never toward returns. */
export type ValuationKind = 'units' | 'fd' | 'ledger' | 'cash';

export function valuationKind(assetClass: string | null | undefined): ValuationKind {
  if (assetClass === 'fd') return 'fd';
  if (assetClass === 'epf') return 'ledger';
  if (assetClass === 'bank') return 'cash';
  return 'units';
}

export interface AssetInfo {
  id: string;
  assetClass: string;
  /** `assets.terms` as stored. */
  terms?: unknown;
}

/** EPF pension (EPS) rows carry this raw type: shown, but outside the balance. */
export const PENSION_RAW_TYPE = 'pension';

export interface LedgerTxn {
  id: string;
  assetId: string;
  accountRef: string;
  /** yyyy-MM-dd */
  date: string;
  type: AssetTxnType;
  rawType?: string | null;
  /** > 0 acquired, < 0 given up. */
  units: number | string | null;
  price?: number | string | null;
  /** > 0 money put into the asset, < 0 money returned to the owner. In `currency`. */
  amount: number | string | null;
  /** Native currency of `amount`; INR when absent. */
  currency?: string | null;
  /** `amount` in rupees at the rate fixed at import. Falls back to `amount` when absent. */
  amountInr?: number | string | null;
  /** Derived from a CDSL statement, never stored; a later CAS replaces it. */
  estimated?: { creditDate: string; navDate: string };
}

export type AwaitingReason = 'no_nav' | 'other_movement' | 'several_folios';

/** CDSL tracks the fund, but its moves since the CAS cannot be costed. */
export interface AwaitingCas {
  reason: AwaitingReason;
  casUnits: number;
  casAsOf: string;
  cdslUnits: number;
  cdslAsOf: string;
}

export interface LatestPrice {
  assetId: string;
  /** yyyy-MM-dd */
  date: string;
  price: number | string;
  /** INR when absent. */
  currency?: string | null;
  /** Rupees per unit of `currency` for valuing this price. Required unless the price is in INR. */
  inrPerUnit?: number | string | null;
  /** yyyy-MM-dd of the rate actually used. */
  rateDate?: string | null;
}

export interface UnitObservation {
  assetId: string;
  accountRef: string;
  /** yyyy-MM-dd */
  asOf: string;
  units: number | string | null;
  /** Rupees. The balance itself for cash and value-only entries. */
  value?: number | string | null;
  /** Days the source may lag trades: a match with the ledger on any day in
   *  [asOf - lagDays, asOf] counts. 0 when absent. */
  lagDays?: number;
}

export interface CashFlow {
  /** yyyy-MM-dd */
  date: string;
  /** Rupees. Negative = paid by the owner, positive = received. */
  amount: number;
}

/** The same holding in its own currency, for assets not priced in rupees. */
export interface NativeFigures {
  currency: string;
  invested: number | null;
  value: number | null;
  unrealisedGain: number | null;
}

export interface FdHoldingFigures extends FdFigures {
  terms: FdTerms;
  principal: number;
  /** Payouts dated on or before the valuation date (or the close date). */
  received: number;
  status: 'active' | 'matured' | 'closed';
  /** Past maturity with a renewal chosen, but no renewed deposit recorded yet. */
  renewalDue: boolean;
  /** What closed it: the recorded amount, or the derived maturity amount. */
  closedAmount: number | null;
  closedOn: string | null;
}

/** The move since the asset's previous price date. */
export interface DayChange {
  /** Rupees. */
  amount: number;
  /** Rupees the move is measured against: the value at the previous price plus money put in since. */
  base: number;
  /** yyyy-MM-dd of the previous price; for a total, the earliest among its holdings. */
  since: string;
}

/** Wider gaps between prices (or from the latest price to today) are not a day's move. */
export const DAY_CHANGE_MAX_GAP_DAYS = 4;

export interface Holding {
  assetId: string;
  kind: ValuationKind;
  /** Still owned: units left, an open deposit, or a balance on record. */
  held: boolean;
  /** yyyy-MM-dd the value is as of: the price date, the valuation date, or the balance date. */
  valueDate: string | null;
  /** Value counts, but there is no cost basis, so invested, gains and XIRR leave it out. */
  valueOnly: boolean;
  /** Bank cash: in net worth, out of investments and returns. */
  isCash: boolean;
  /** Null unless kind is fd and the terms could be read. */
  fd: FdHoldingFigures | null;
  /** EPF pension (EPS) contributions, outside value. Null for other classes. */
  pension: number | null;
  /** A ledger's rows up to its latest balance entry do not add up to that balance. */
  balanceMismatch: boolean;
  /** Units valued: the ledger's, or for an incomplete history the latest statement's plus later rows. */
  units: number;
  /** Units the imported rows add up to; differs from `units` only for an incomplete history. */
  ledgerUnits: number;
  /** An incomplete history with more sold than bought and no statement: units, value and returns are unknown. */
  unitsUnknown: boolean;
  /** Latest statement date the units of an incomplete history come from; with unknown units, the
   *  statement that later sales exceed. */
  valuedFromStatement: string | null;
  /** FIFO cost of the units still held, in rupees. Null when history is incomplete. */
  invested: number | null;
  /** units x latest price, in rupees. Null when the asset has no price, or no exchange rate for a foreign price. */
  value: number | null;
  unrealisedGain: number | null;
  /** Null when history is incomplete. */
  realisedGain: number | null;
  dividends: number;
  /** Fees, commissions and stamp duty paid, in rupees. Outside invested and gains, inside XIRR. */
  charges: number;
  xirr: number | null;
  /** Null for rupee assets. */
  native: NativeFigures | null;
  /** Rupees per unit of the price's currency used for `value`; null for rupee prices. */
  fxRate: number | null;
  fxRateDate: string | null;
  /** A sell or reversal needed more units than the lots held. */
  incompleteHistory: boolean;
  price: number | null;
  priceDate: string | null;
  /** Sum of each account's latest observed closing units. Null if never observed. */
  observedUnits: number | null;
  observedAsOf: string | null;
  /** Ledger units and observed units differ by more than UNIT_TOLERANCE. */
  unitsMismatch: boolean;
  /** Dated flows behind the XIRR, without the terminal value. */
  flows: CashFlow[];
  /** Null for deposits, EPF and cash, and when no recent previous price exists. */
  dayChange: DayChange | null;
  /** Rows estimated from CDSL inside these figures; amount is rupees put in by estimated purchases. */
  estimated: { count: number; amount: number } | null;
  /** Units and value from CDSL, left out of invested, returns and XIRR until the next CAS. */
  awaitingCas: AwaitingCas | null;
}

export interface PortfolioTotals {
  /** Every valued investment, including ones with incomplete history. Excludes bank cash. */
  value: number;
  /** Bank balances. */
  cash: number;
  /** value + cash. */
  netWorth: number;
  /** Investments valued from a balance alone, left out of invested, gains and XIRR. */
  valueOnlyCount: number;
  invested: number;
  unrealisedGain: number;
  realisedGain: number;
  xirr: number | null;
  /** Holdings left out of invested, gains and XIRR for incomplete history. */
  excludedCount: number;
  /** Of those, held ones with no value either (units unknown, or deposit terms unreadable). */
  excludedNoValueCount: number;
  /** Funds valued from CDSL units and left out of invested, gains and XIRR until the next CAS. */
  awaitingCasCount: number;
  /** Rupees put in by purchases estimated from CDSL, and how many estimated rows the totals include. */
  estimatedAmount: number;
  estimatedCount: number;
  /** Holdings with units but no price: absent from value and unrealised gain. */
  unpricedCount: number;
  /** Summed over holdings that have one. */
  dayChange: DayChange | null;
}

export interface Portfolio {
  /** Ranked by value, largest first. */
  holdings: Holding[];
  totals: PortfolioTotals;
}

const UNIT_DECIMALS = 8;
const PRICE_DECIMALS = 6;
const MONEY_DECIMALS = 2;

/** Units reconcile within 0.001 (PLAN-investments.md). */
export const UNIT_TOLERANCE = 0.001;
const UNIT_TOLERANCE_SCALED = 100_000n;
/** 0.001 BTC is worth thousands of rupees; 0.000001 absorbs CoinDCX's sub-8-decimal instant quantities rounded per trade. */
const CRYPTO_TOLERANCE_SCALED = 100n;

/** Units below this are treated as zero, and unit counts this close as equal. */
export const unitToleranceFor = (assetClass: string | null | undefined) =>
  assetClass === 'crypto' ? CRYPTO_TOLERANCE_SCALED : UNIT_TOLERANCE_SCALED;

const STAMP_DUTY = 'STAMP_DUTY_TAX';

/** A decimal as an integer scaled by 10^decimals. Numbers go through toFixed,
 *  which yields the shortest-roundtrip digits; strings are read digit by digit
 *  and truncated past `decimals`. */
export function toScaled(value: number | string | null | undefined, decimals: number): bigint {
  if (value === null || value === undefined || value === '') return 0n;
  const text = typeof value === 'number' ? value.toFixed(decimals) : value.trim();
  const match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(text);
  if (!match || (match[2] === '' && !match[3])) return 0n;
  const frac = (match[3] ?? '').padEnd(decimals, '0').slice(0, decimals);
  const magnitude = BigInt((match[2] || '0') + frac);
  return match[1] === '-' ? -magnitude : magnitude;
}

const toPaise = (v: number | string | null | undefined) => toScaled(v, MONEY_DECIMALS);
const toUnits = (v: number | string | null | undefined) => toScaled(v, UNIT_DECIMALS);
const rupees = (paise: bigint) => Number(paise) / 100;
const unitsNumber = (scaled: bigint) => Number(scaled) / 1e8;
const abs = (v: bigint) => (v < 0n ? -v : v);

function divRound(numerator: bigint, denominator: bigint): bigint {
  const half = denominator / 2n;
  return numerator >= 0n
    ? (numerator + half) / denominator
    : -((-numerator + half) / denominator);
}

/** True when two unit counts differ by more than UNIT_TOLERANCE. */
export function unitsDiffer(a: number | string | null, b: number | string | null): boolean {
  return abs(toUnits(a) - toUnits(b)) > UNIT_TOLERANCE_SCALED;
}

const ACQUISITIONS: ReadonlySet<AssetTxnType> = new Set(['buy', 'switch_in', 'dividend_reinvest']);
const DISPOSALS: ReadonlySet<AssetTxnType> = new Set(['sell', 'switch_out']);

// Within one day the statement's row order is not kept, so acquisitions go
// first: a same-day switch or reversal must find the units it gives up.
function dayRank(type: AssetTxnType): number {
  if (ACQUISITIONS.has(type)) return 0;
  if (type === 'reversal') return 1;
  if (DISPOSALS.has(type)) return 2;
  return 3;
}

interface Lot {
  units: bigint;
  cost: bigint;
}

interface AccountResult {
  lots: Lot[];
  realised: bigint;
  dividends: bigint;
  charges: bigint;
  incomplete: boolean;
  flows: { date: string; paise: bigint }[];
}

type AmountOf = (t: LedgerTxn) => bigint;

const isStampDuty = (t: LedgerTxn) => t.type === 'tax' && t.rawType === STAMP_DUTY;

/** Each acquisition's share of its day's stamp duty, in paise, keyed by txn id.
 *  Split in proportion to amount with the rounding remainder carried forward,
 *  so the shares always sum to the duty exactly. `orphanDays` are days with
 *  duty but no acquisition to carry it. */
function dutyShares(
  txns: LedgerTxn[],
  amountOf: AmountOf,
): { shares: Map<string, bigint>; orphanDays: Set<string> } {
  const dutyByDay = new Map<string, bigint>();
  const buysByDay = new Map<string, LedgerTxn[]>();
  for (const t of txns) {
    if (isStampDuty(t)) {
      dutyByDay.set(t.date, (dutyByDay.get(t.date) ?? 0n) + amountOf(t));
    } else if (ACQUISITIONS.has(t.type) && toUnits(t.units) > 0n) {
      const list = buysByDay.get(t.date) ?? [];
      list.push(t);
      buysByDay.set(t.date, list);
    }
  }

  const shares = new Map<string, bigint>();
  const orphanDays = new Set<string>();
  for (const [date, duty] of dutyByDay) {
    const buys = buysByDay.get(date);
    if (duty === 0n) continue;
    if (!buys) {
      orphanDays.add(date);
      continue;
    }
    const weights = buys.map((b) => abs(amountOf(b)));
    const total = weights.reduce((s, w) => s + w, 0n);
    let cumulative = 0n;
    let assigned = 0n;
    buys.forEach((b, i) => {
      cumulative += total === 0n ? 1n : weights[i];
      const upTo = (duty * cumulative) / (total === 0n ? BigInt(buys.length) : total);
      shares.set(b.id, upTo - assigned);
      assigned = upTo;
    });
  }
  return { shares, orphanDays };
}

function takeFromLot(lot: Lot, want: bigint): { units: bigint; cost: bigint } {
  const units = want < lot.units ? want : lot.units;
  const cost = units === lot.units ? lot.cost : divRound(lot.cost * units, lot.units);
  lot.units -= units;
  lot.cost -= cost;
  return { units, cost };
}

/** Removes `want` units from the oldest (or newest) lots. Returns the cost
 *  removed and how many units could not be found. */
function consume(lots: Lot[], want: bigint, from: 'oldest' | 'newest') {
  let remaining = want;
  let cost = 0n;
  while (remaining > 0n && lots.length > 0) {
    const lot = from === 'oldest' ? lots[0] : lots[lots.length - 1];
    const taken = takeFromLot(lot, remaining);
    remaining -= taken.units;
    cost += taken.cost;
    if (lot.units === 0n) {
      if (from === 'oldest') lots.shift();
      else lots.pop();
    }
  }
  return { cost, shortfall: remaining };
}

/** Takes back the purchase a reversal undoes: the newest lot with the same units and cost,
 *  else the newest with the same units, else the newest lots. */
function reverseLot(lots: Lot[], units: bigint, cost: bigint) {
  const sameUnits = lots.flatMap((l, i) => (l.units === units ? [i] : []));
  const exact = sameUnits.filter((i) => lots[i].cost === cost);
  const match = exact.length > 0 ? exact[exact.length - 1] : sameUnits[sameUnits.length - 1];
  if (match === undefined) return consume(lots, units, 'newest');
  const [lot] = lots.splice(match, 1);
  return { cost: lot.cost, shortfall: 0n };
}

// Lots are kept per account_ref: a redemption from one folio cannot consume
// units bought in another.
function walkAccount(txns: LedgerTxn[], amountOf: AmountOf, tolerance: bigint): AccountResult {
  const ordered = txns
    .map((t, i) => ({ t, i }))
    .sort(
      (a, b) =>
        a.t.date.localeCompare(b.t.date) || dayRank(a.t.type) - dayRank(b.t.type) || a.i - b.i,
    )
    .map((x) => x.t);
  const { shares: duty, orphanDays } = dutyShares(ordered, amountOf);

  const out: AccountResult = {
    lots: [],
    realised: 0n,
    dividends: 0n,
    charges: 0n,
    incomplete: false,
    flows: [],
  };

  for (const t of ordered) {
    const units = toUnits(t.units);
    const amount = amountOf(t);

    if (ACQUISITIONS.has(t.type)) {
      // Stamp duty is money spent, not money invested: it is left out of the
      // lot's cost but stays in the cash paid, so XIRR reflects the true outlay.
      if (units > 0n) out.lots.push({ units, cost: amount });
      out.charges += duty.get(t.id) ?? 0n;
      const paid = amount + (duty.get(t.id) ?? 0n);
      // A reinvested dividend never left or entered the owner's pocket.
      if (t.type !== 'dividend_reinvest' && paid !== 0n) {
        out.flows.push({ date: t.date, paise: -paid });
      }
    } else if (DISPOSALS.has(t.type)) {
      const proceeds = abs(amount);
      if (units < 0n) {
        const { cost, shortfall } = consume(out.lots, -units, 'oldest');
        if (shortfall > tolerance) out.incomplete = true;
        out.realised += proceeds - cost;
      }
      if (proceeds !== 0n) out.flows.push({ date: t.date, paise: proceeds });
    } else if (t.type === 'dividend_payout') {
      const paid = abs(amount);
      out.dividends += paid;
      if (paid !== 0n) out.flows.push({ date: t.date, paise: paid });
    } else if (t.type === 'reversal') {
      if (units < 0n) {
        const { shortfall } = reverseLot(out.lots, -units, -amount);
        if (shortfall > tolerance) out.incomplete = true;
      } else if (units > 0n) {
        out.lots.push({ units, cost: amount > 0n ? amount : 0n });
      }
      if (amount !== 0n) out.flows.push({ date: t.date, paise: -amount });
    } else if (t.type === 'fee' || (isStampDuty(t) && orphanDays.has(t.date))) {
      // Charges are money spent, like stamp duty: outside cost and realised
      // gain, inside the cash paid that XIRR is computed from.
      const paid = abs(amount);
      out.charges += paid;
      if (paid !== 0n) out.flows.push({ date: t.date, paise: -paid });
    }
  }
  return out;
}

const DAY_MS = 86_400_000;

function dayNumber(date: string): number {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  return Date.UTC(y, m - 1, d) / DAY_MS;
}

/** Annualised money-weighted return over dated flows (actual/365).
 *  Null when it cannot be computed: fewer than two flows, no sign change, or
 *  no root between -99.99% and 1,000,000%. */
export function xirr(flows: CashFlow[]): number | null {
  const live = flows.filter((f) => f.amount !== 0 && Number.isFinite(f.amount));
  if (live.length < 2) return null;
  if (!live.some((f) => f.amount > 0) || !live.some((f) => f.amount < 0)) return null;

  const start = Math.min(...live.map((f) => dayNumber(f.date)));
  const points = live.map((f) => ({ years: (dayNumber(f.date) - start) / 365, amount: f.amount }));
  const npv = (rate: number) =>
    points.reduce((sum, p) => sum + p.amount / Math.pow(1 + rate, p.years), 0);

  let lo = -0.9999;
  let hi = 1;
  let fLo = npv(lo);
  let fHi = npv(hi);
  while (fLo * fHi > 0 && hi < 1e4) {
    hi *= 10;
    fHi = npv(hi);
  }
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || fLo * fHi > 0) return null;
  if (fLo === 0) return lo;
  if (fHi === 0) return hi;

  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (fMid === 0 || hi - lo < 1e-10) return mid;
    if (fLo * fMid < 0) {
      hi = mid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  return null;
}

/** Sum of each account's most recent observed closing units for one asset. */
export function latestObservedUnits(
  observations: UnitObservation[],
): { units: number; asOf: string; lagDays: number } | null {
  const latest = new Map<string, UnitObservation>();
  for (const o of observations) {
    if (o.units === null || o.units === undefined) continue;
    const seen = latest.get(o.accountRef);
    if (!seen || o.asOf > seen.asOf) latest.set(o.accountRef, o);
  }
  if (latest.size === 0) return null;
  let total = 0n;
  let asOf = '';
  let lagDays = 0;
  for (const o of latest.values()) {
    total += toUnits(o.units);
    if (o.asOf > asOf) asOf = o.asOf;
    lagDays = Math.max(lagDays, o.lagDays ?? 0);
  }
  return { units: unitsNumber(total), asOf, lagDays };
}

const shiftDate = (date: string, days: number) =>
  new Date((dayNumber(date) + days) * DAY_MS).toISOString().slice(0, 10);

/** The ledger agrees with a statement when its units on the statement date,
 *  or on any day the source may lag by, equal the statement's. Trades after
 *  the statement date are not the statement's to know about. */
function agreesWithObservation(
  txns: LedgerTxn[],
  observed: { units: number; asOf: string; lagDays: number },
  tolerance: bigint,
): boolean {
  const target = toUnits(observed.units);
  for (let back = 0; back <= observed.lagDays; back++) {
    const cut = shiftDate(observed.asOf, -back);
    const units = txns.reduce((sum, t) => (t.date <= cut ? sum + toUnits(t.units) : sum), 0n);
    if (abs(units - target) <= tolerance) return true;
  }
  return false;
}

/** One asset's holding from its own ledger rows (every row must share assetId). */
const FX_DECIMALS = 8;
const isRupee = (currency: string | null | undefined) => !currency || currency === 'INR';
const rupeeAmount: AmountOf = (t) =>
  toPaise(t.amountInr !== null && t.amountInr !== undefined && t.amountInr !== '' ? t.amountInr : t.amount);
const nativeAmount: AmountOf = (t) => toPaise(t.amount);

function fxOf(price: LatestPrice): bigint | null {
  return isRupee(price.currency) ? null : toScaled(price.inrPerUnit ?? null, FX_DECIMALS) || null;
}

// A foreign price with no exchange rate has no rupee value: it is left out
// rather than added to rupee totals as if it were rupees.
function rupeeValue(unitsScaled: bigint, price: LatestPrice): bigint | null {
  const scaledPrice = unitsScaled * toScaled(price.price, PRICE_DECIMALS);
  if (isRupee(price.currency)) return divRound(scaledPrice, 10n ** BigInt(UNIT_DECIMALS + PRICE_DECIMALS - MONEY_DECIMALS));
  const fx = fxOf(price);
  if (fx === null) return null;
  return divRound(scaledPrice * fx, 10n ** BigInt(UNIT_DECIMALS + PRICE_DECIMALS + FX_DECIMALS - MONEY_DECIMALS));
}

/** Value at the latest price, less value at the previous price, less money put in between.
 *  Units come from ledger rows dated on or before each price date, so a trade after
 *  the latest price is not counted against a price that predates it. */
export function dayChange(
  txns: LedgerTxn[],
  flows: { date: string; paise: bigint }[],
  latest: LatestPrice | null,
  previous: LatestPrice | null,
  asOf: string,
): DayChange | null {
  if (!latest || !previous || previous.date >= latest.date) return null;
  if (dayNumber(latest.date) - dayNumber(previous.date) > DAY_CHANGE_MAX_GAP_DAYS) return null;
  if (dayNumber(asOf) - dayNumber(latest.date) > DAY_CHANGE_MAX_GAP_DAYS) return null;
  let unitsThen = 0n;
  let unitsNow = 0n;
  for (const t of txns) {
    if (t.date <= previous.date) unitsThen += toUnits(t.units);
    if (t.date <= latest.date) unitsNow += toUnits(t.units);
  }
  if (unitsThen <= 0n && unitsNow <= 0n) return null;
  const then = rupeeValue(unitsThen, previous);
  const now = rupeeValue(unitsNow, latest);
  if (then === null || now === null) return null;
  const putIn = flows.reduce((s, f) => (f.date > previous.date && f.date <= latest.date ? s - f.paise : s), 0n);
  return { amount: rupees(now - then - putIn), base: rupees(then + putIn), since: previous.date };
}

function walkAll(byAccount: Map<string, LedgerTxn[]>, amountOf: AmountOf, tolerance: bigint) {
  let invested = 0n;
  let realised = 0n;
  let dividends = 0n;
  let charges = 0n;
  let incomplete = false;
  const incompleteAccounts = new Set<string>();
  const flows: { date: string; paise: bigint }[] = [];
  for (const [account, accountTxns] of byAccount) {
    const r = walkAccount(accountTxns, amountOf, tolerance);
    if (r.incomplete) incompleteAccounts.add(account);
    invested += r.lots.reduce((s, l) => s + l.cost, 0n);
    realised += r.realised;
    dividends += r.dividends;
    charges += r.charges;
    incomplete = incomplete || r.incomplete;
    flows.push(...r.flows);
  }
  flows.sort((a, b) => a.date.localeCompare(b.date));
  return { invested, realised, dividends, charges, incomplete, incompleteAccounts, flows };
}

/**
 * Units of an incomplete history, account by account: a complete account counts
 * its ledger; an incomplete one its latest statement plus its rows after it, or
 * its ledger when it has no statement. Units are null when any account comes out
 * below zero, so a positive account cannot hide one whose holding is unknown.
 * `statementAsOf` is the latest statement used, or for unknown units the
 * statement of the account that went below zero.
 */
function incompleteUnits(
  byAccount: Map<string, LedgerTxn[]>,
  incompleteAccounts: Set<string>,
  observations: UnitObservation[],
  tolerance: bigint,
): { units: bigint | null; statementAsOf: string | null; mismatch: boolean } {
  const statements = new Map<string, UnitObservation>();
  for (const o of observations) {
    if (o.units === null || o.units === undefined) continue;
    const seen = statements.get(o.accountRef);
    if (!seen || o.asOf > seen.asOf) statements.set(o.accountRef, o);
  }
  let total = 0n;
  let statementAsOf: string | null = null;
  let mismatch = false;
  for (const account of new Set([...byAccount.keys(), ...statements.keys()])) {
    const rows = byAccount.get(account) ?? [];
    const statement = statements.get(account);
    let units: bigint;
    if (statement && (incompleteAccounts.has(account) || rows.length === 0)) {
      units = rows.reduce((sum, t) => (t.date > statement.asOf ? sum + toUnits(t.units) : sum), toUnits(statement.units));
      if (units < -tolerance) return { units: null, statementAsOf: statement.asOf, mismatch: false };
      if (statementAsOf === null || statement.asOf > statementAsOf) statementAsOf = statement.asOf;
    } else {
      units = rows.reduce((sum, t) => sum + toUnits(t.units), 0n);
      if (units < -tolerance) return { units: null, statementAsOf: null, mismatch: false };
      if (statement) {
        const observed = { units: Number(statement.units), asOf: statement.asOf, lagDays: statement.lagDays ?? 0 };
        mismatch ||= !agreesWithObservation(rows.filter((t) => !t.estimated), observed, tolerance);
      }
    }
    total += units;
  }
  return { units: total, statementAsOf, mismatch };
}

export function computeHolding(
  assetId: string,
  txns: LedgerTxn[],
  price: LatestPrice | null,
  observations: UnitObservation[] = [],
  unitTolerance: bigint = UNIT_TOLERANCE_SCALED,
  day: { previousPrice: LatestPrice | null; asOf: string } | null = null,
): Holding {
  const byAccount = new Map<string, LedgerTxn[]>();
  let unitsScaled = 0n;
  for (const t of txns) {
    unitsScaled += toUnits(t.units);
    const list = byAccount.get(t.accountRef) ?? [];
    list.push(t);
    byAccount.set(t.accountRef, list);
  }

  const inr = walkAll(byAccount, rupeeAmount, unitTolerance);
  const { invested, realised, dividends, charges, incomplete } = inr;
  const flows: CashFlow[] = inr.flows.map((f) => ({ date: f.date, amount: rupees(f.paise) }));

  const observed = latestObservedUnits(observations);
  const partial = incomplete ? incompleteUnits(byAccount, inr.incompleteAccounts, observations, unitTolerance) : null;
  const unitsUnknown = partial !== null && partial.units === null;
  const valued = partial ? partial.units : unitsScaled;
  const held = valued === null || valued > unitTolerance;
  const nativeCurrency = txns.find((t) => !isRupee(t.currency))?.currency ?? price?.currency ?? 'INR';
  const priceInRupees = price !== null && isRupee(price.currency);
  const fxScaled = price === null ? null : fxOf(price);
  const nativeValuePaise =
    price === null || valued === null
      ? null
      : divRound(
          valued * toScaled(price.price, PRICE_DECIMALS),
          10n ** BigInt(UNIT_DECIMALS + PRICE_DECIMALS - MONEY_DECIMALS),
        );
  const valuePaise = price === null || valued === null ? null : rupeeValue(valued, price);

  let native: NativeFigures | null = null;
  if (!isRupee(nativeCurrency)) {
    const n = walkAll(byAccount, nativeAmount, unitTolerance);
    const nativeValue = price !== null && !priceInRupees ? nativeValuePaise : null;
    native = {
      currency: nativeCurrency,
      invested: n.incomplete ? null : rupees(n.invested),
      value: nativeValue === null ? null : rupees(nativeValue),
      unrealisedGain: n.incomplete || nativeValue === null ? null : rupees(nativeValue - n.invested),
    };
  }

  let rate: number | null = null;
  if (!incomplete && (!held || valuePaise !== null)) {
    const terminal: CashFlow[] =
      held && valuePaise !== null && price !== null
        ? [{ date: price.date, amount: rupees(valuePaise) }]
        : [];
    rate = xirr([...flows, ...terminal]);
  }

  return {
    assetId,
    kind: 'units',
    held,
    valueDate: price?.date ?? null,
    valueOnly: false,
    isCash: false,
    fd: null,
    pension: null,
    balanceMismatch: false,
    units: valued === null ? 0 : unitsNumber(valued),
    ledgerUnits: unitsNumber(unitsScaled),
    unitsUnknown,
    valuedFromStatement: partial?.statementAsOf ?? null,
    invested: incomplete ? null : rupees(invested),
    value: valuePaise === null ? null : rupees(valuePaise),
    unrealisedGain: incomplete || valuePaise === null ? null : rupees(valuePaise - invested),
    realisedGain: incomplete ? null : rupees(realised),
    dividends: rupees(dividends),
    charges: rupees(charges),
    xirr: rate,
    native,
    fxRate: fxScaled === null ? null : Number(fxScaled) / 10 ** FX_DECIMALS,
    fxRateDate: fxScaled === null ? null : (price?.rateDate ?? null),
    incompleteHistory: incomplete,
    price: price === null ? null : Number(price.price),
    priceDate: price?.date ?? null,
    observedUnits: observed?.units ?? null,
    observedAsOf: observed?.asOf ?? null,
    // An estimated credit can be dated on the statement day itself (NAV of the allotment day).
    unitsMismatch: partial
      ? partial.mismatch
      : observed !== null &&
      !agreesWithObservation(txns.filter((t) => !t.estimated), observed, unitTolerance),
    flows,
    dayChange: day && valued === unitsScaled ? dayChange(txns, inr.flows, price, day.previousPrice, day.asOf) : null,
    estimated: estimatedSummary(txns),
    awaitingCas: null,
  };
}

function estimatedSummary(txns: LedgerTxn[]): Holding['estimated'] {
  const rows = txns.filter((t) => t.estimated);
  if (rows.length === 0) return null;
  const paise = rows.reduce((sum, t) => (toPaise(t.amount) > 0n ? sum + toPaise(t.amount) : sum), 0n);
  return { count: rows.length, amount: rupees(paise) };
}

/** A fund valued at CDSL's units while its moves since the CAS wait to be costed. */
function withCdslUnits(h: Holding, awaiting: AwaitingCas, price: LatestPrice | null): Holding {
  const unitsScaled = toUnits(awaiting.cdslUnits);
  const valuePaise = price === null ? null : rupeeValue(unitsScaled, price);
  return {
    ...h,
    held: unitsScaled > UNIT_TOLERANCE_SCALED,
    units: unitsNumber(unitsScaled),
    unitsUnknown: false,
    valuedFromStatement: null,
    value: valuePaise === null ? null : rupees(valuePaise),
    invested: null,
    unrealisedGain: null,
    realisedGain: null,
    xirr: null,
    flows: [],
    dayChange: null,
    unitsMismatch: false,
    estimated: null,
    awaitingCas: awaiting,
  };
}

function blankHolding(assetId: string, kind: ValuationKind): Holding {
  return {
    assetId,
    kind,
    held: false,
    valueDate: null,
    valueOnly: false,
    isCash: kind === 'cash',
    fd: null,
    pension: null,
    balanceMismatch: false,
    units: 0,
    ledgerUnits: 0,
    unitsUnknown: false,
    valuedFromStatement: null,
    invested: null,
    value: null,
    unrealisedGain: null,
    realisedGain: null,
    dividends: 0,
    charges: 0,
    xirr: null,
    native: null,
    fxRate: null,
    fxRateDate: null,
    incompleteHistory: false,
    price: null,
    priceDate: null,
    observedUnits: null,
    observedAsOf: null,
    unitsMismatch: false,
    flows: [],
    dayChange: null,
    estimated: null,
    awaitingCas: null,
  };
}

/** Sum of each account's most recent balance entry. */
function latestObservedValue(observations: UnitObservation[]): { paise: bigint; asOf: string } | null {
  const latest = new Map<string, UnitObservation>();
  for (const o of observations) {
    if (o.value === null || o.value === undefined || o.value === '') continue;
    const seen = latest.get(o.accountRef);
    if (!seen || o.asOf > seen.asOf) latest.set(o.accountRef, o);
  }
  if (latest.size === 0) return null;
  let paise = 0n;
  let asOf = '';
  for (const o of latest.values()) {
    paise += toPaise(o.value);
    if (o.asOf > asOf) asOf = o.asOf;
  }
  return { paise, asOf };
}

function withXirr(h: Holding): Holding {
  const terminal: CashFlow[] =
    h.held && h.value !== null && h.valueDate !== null ? [{ date: h.valueDate, amount: h.value }] : [];
  return { ...h, xirr: h.held && h.value === null ? null : xirr([...h.flows, ...terminal]) };
}

const byDate = (a: CashFlow, b: CashFlow) => a.date.localeCompare(b.date);

/** A fixed deposit from its principal row(s), an optional close row, and its terms. */
export function computeFdHolding(
  assetId: string,
  txns: LedgerTxn[],
  rawTerms: unknown,
  asOf: string,
): Holding {
  const base = blankHolding(assetId, 'fd');
  const terms = parseFdTerms(rawTerms);
  const contributions = txns.filter((t) => t.type === 'contribution');
  const principalPaise = contributions.reduce((s, t) => s + rupeeAmount(t), 0n);
  const close = txns
    .filter((t) => t.type === 'fd_close')
    .sort((a, b) => b.date.localeCompare(a.date))[0];

  if (!terms || principalPaise <= 0n) {
    return { ...base, held: !close, valueDate: asOf, incompleteHistory: true };
  }

  const principal = rupees(principalPaise);
  const figures = fdFigures(principal, terms, asOf);
  const deposits: CashFlow[] = contributions.map((t) => ({ date: t.date, amount: -rupees(rupeeAmount(t)) }));
  const paidBy = (cutoff: string, inclusive: boolean) =>
    figures.payouts.filter((p) => (inclusive ? p.date <= cutoff : p.date < cutoff));
  const sumOf = (payouts: CashFlow[]) => payouts.reduce((s, p) => s + toPaise(p.amount), 0n);
  const fd = (extra: Partial<FdHoldingFigures>): FdHoldingFigures => ({
    ...figures,
    terms,
    principal,
    received: 0,
    status: 'active',
    renewalDue: false,
    closedAmount: null,
    closedOn: null,
    ...extra,
  });

  if (close) {
    // The close amount is everything paid that day, so a payout due the same day is inside it;
    // a close after maturity is the maturity payment, landing late, with the last payout inside it.
    const payouts = paidBy(close.date < terms.maturityDate ? close.date : terms.maturityDate, false);
    const closedPaise = abs(rupeeAmount(close));
    const receivedPaise = sumOf(payouts);
    return withXirr({
      ...base,
      valueDate: close.date,
      value: 0,
      invested: 0,
      unrealisedGain: 0,
      realisedGain: rupees(closedPaise + receivedPaise - principalPaise),
      flows: [...deposits, ...payouts, { date: close.date, amount: rupees(closedPaise) }].sort(byDate),
      fd: fd({
        received: rupees(receivedPaise),
        status: 'closed',
        closedAmount: rupees(closedPaise),
        closedOn: close.date,
      }),
    });
  }

  if (asOf >= terms.maturityDate) {
    const payouts = paidBy(terms.maturityDate, true);
    const receivedPaise = sumOf(payouts);
    const maturityPaise = toPaise(figures.maturityAmount);
    if (terms.onMaturity === 'pay') {
      return withXirr({
        ...base,
        valueDate: terms.maturityDate,
        value: 0,
        invested: 0,
        unrealisedGain: 0,
        realisedGain: rupees(maturityPaise + receivedPaise - principalPaise),
        flows: [...deposits, ...payouts, { date: terms.maturityDate, amount: figures.maturityAmount }].sort(byDate),
        fd: fd({
          received: rupees(receivedPaise),
          status: 'matured',
          closedAmount: figures.maturityAmount,
          closedOn: terms.maturityDate,
        }),
      });
    }
    const keepsInterest = terms.onMaturity === 'renew_all';
    const interestPaidPaise = keepsInterest ? 0n : maturityPaise - principalPaise;
    const valuePaise = keepsInterest ? maturityPaise : principalPaise;
    const interestFlow: CashFlow[] =
      interestPaidPaise > 0n ? [{ date: terms.maturityDate, amount: rupees(interestPaidPaise) }] : [];
    return withXirr({
      ...base,
      held: true,
      valueDate: asOf,
      value: rupees(valuePaise),
      invested: principal,
      unrealisedGain: rupees(valuePaise - principalPaise),
      realisedGain: rupees(receivedPaise + interestPaidPaise),
      flows: [...deposits, ...payouts, ...interestFlow].sort(byDate),
      fd: fd({ received: rupees(receivedPaise), status: 'matured', renewalDue: true }),
    });
  }

  const payouts = paidBy(asOf, true);
  const receivedPaise = sumOf(payouts);
  const valuePaise = toPaise(figures.accruedValue);
  return withXirr({
    ...base,
    held: true,
    valueDate: asOf,
    value: rupees(valuePaise),
    invested: principal,
    unrealisedGain: rupees(valuePaise - principalPaise),
    realisedGain: rupees(receivedPaise),
    flows: [...deposits, ...payouts].sort(byDate),
    fd: fd({ received: rupees(receivedPaise) }),
  });
}

const PAID_IN: ReadonlySet<AssetTxnType> = new Set(['contribution', 'transfer_in']);
const PAID_OUT: ReadonlySet<AssetTxnType> = new Set(['withdrawal', 'transfer_out']);

/** A balance kept as a ledger (EPF): value is the sum of its rows, gain is the
 *  interest credited. With no rows, the latest balance entry stands alone and
 *  the holding is value-only. A transfer between two imported member IDs
 *  leaves one as an outflow and enters the other as an inflow, so together
 *  they cancel in the portfolio. */
export function computeLedgerHolding(
  assetId: string,
  txns: LedgerTxn[],
  observations: UnitObservation[],
): Holding {
  const base = blankHolding(assetId, 'ledger');
  const pensionPaise = txns
    .filter((t) => t.rawType === PENSION_RAW_TYPE)
    .reduce((s, t) => s + rupeeAmount(t), 0n);
  const own = txns.filter((t) => t.rawType !== PENSION_RAW_TYPE);
  const pension = txns.length > own.length ? rupees(pensionPaise) : null;

  if (own.length === 0) {
    const observed = latestObservedValue(observations);
    if (!observed) return { ...base, pension };
    return {
      ...base,
      pension,
      held: observed.paise > 0n,
      valueOnly: true,
      valueDate: observed.asOf,
      value: rupees(observed.paise),
    };
  }

  let balance = 0n;
  let interest = 0n;
  const flows: CashFlow[] = [];
  let lastDate = '';
  for (const t of own) {
    const amount = rupeeAmount(t);
    balance += amount;
    if (t.date > lastDate) lastDate = t.date;
    if (t.type === 'interest') interest += amount;
    else if (PAID_IN.has(t.type) && amount !== 0n) flows.push({ date: t.date, amount: -rupees(abs(amount)) });
    else if (PAID_OUT.has(t.type) && amount !== 0n) flows.push({ date: t.date, amount: rupees(abs(amount)) });
  }
  const observedAsOf = observations.reduce((d, o) => (o.asOf > d ? o.asOf : d), '');
  const valueDate = observedAsOf > lastDate ? observedAsOf : lastDate;
  const observed = latestObservedValue(observations);
  const balanceAtObservation = observed
    ? own.reduce((s, t) => (t.date <= observed.asOf ? s + rupeeAmount(t) : s), 0n)
    : null;
  const balanceMismatch =
    observed !== null && balanceAtObservation !== null && abs(balanceAtObservation - observed.paise) > 100n;

  return withXirr({
    ...base,
    pension,
    balanceMismatch,
    held: balance > 0n,
    valueDate,
    value: rupees(balance),
    invested: rupees(balance - interest),
    unrealisedGain: rupees(interest),
    realisedGain: 0,
    flows: flows.sort(byDate),
  });
}

/** A bank balance: its latest entry per account. */
export function computeCashHolding(assetId: string, observations: UnitObservation[]): Holding {
  const base = blankHolding(assetId, 'cash');
  const observed = latestObservedValue(observations);
  if (!observed) return base;
  return { ...base, held: true, valueDate: observed.asOf, value: rupees(observed.paise) };
}

/** Every asset's holding plus portfolio totals. Assets with incomplete history
 *  count toward value only; bank cash counts toward net worth only.
 *  Without `assets`, every asset is valued by units and price. */
export function computePortfolio(input: {
  transactions: LedgerTxn[];
  prices: LatestPrice[];
  /** Each asset's price on the price date before its latest, for the 1D change. */
  previousPrices?: LatestPrice[];
  observations?: UnitObservation[];
  assets?: AssetInfo[];
  /** yyyy-MM-dd that deposits are accrued to. Today when absent. */
  asOf?: string;
  /** Funds to value at CDSL's units, left out of returns; each gets a holding even with no ledger rows. */
  awaitingCas?: Map<string, AwaitingCas>;
}): Portfolio {
  const asOf = input.asOf ?? new Date().toISOString().slice(0, 10);
  const txnsByAsset = new Map<string, LedgerTxn[]>();
  for (const t of input.transactions) {
    const list = txnsByAsset.get(t.assetId) ?? [];
    list.push(t);
    txnsByAsset.set(t.assetId, list);
  }
  const priceByAsset = new Map(input.prices.map((p) => [p.assetId, p]));
  const previousByAsset = new Map((input.previousPrices ?? []).map((p) => [p.assetId, p]));
  const obsByAsset = new Map<string, UnitObservation[]>();
  for (const o of input.observations ?? []) {
    const list = obsByAsset.get(o.assetId) ?? [];
    list.push(o);
    obsByAsset.set(o.assetId, list);
  }
  const infoById = new Map((input.assets ?? []).map((a) => [a.id, a]));

  // Unit-priced assets need ledger rows; the other kinds can be valued from
  // terms or balance entries alone.
  const assetIds = new Set(txnsByAsset.keys());
  for (const assetId of input.awaitingCas?.keys() ?? []) assetIds.add(assetId);
  for (const a of input.assets ?? []) {
    if (valuationKind(a.assetClass) !== 'units') assetIds.add(a.id);
  }

  const holdings = [...assetIds]
    .map((assetId) => {
      const info = infoById.get(assetId);
      const txns = txnsByAsset.get(assetId) ?? [];
      const observations = obsByAsset.get(assetId) ?? [];
      switch (valuationKind(info?.assetClass)) {
        case 'fd':
          return computeFdHolding(assetId, txns, info?.terms, asOf);
        case 'ledger':
          return computeLedgerHolding(assetId, txns, observations);
        case 'cash':
          return computeCashHolding(assetId, observations);
        default: {
          const h = computeHolding(
            assetId,
            txns,
            priceByAsset.get(assetId) ?? null,
            observations,
            unitToleranceFor(info?.assetClass),
            { previousPrice: previousByAsset.get(assetId) ?? null, asOf },
          );
          const awaiting = input.awaitingCas?.get(assetId);
          return awaiting ? withCdslUnits(h, awaiting, priceByAsset.get(assetId) ?? null) : h;
        }
      }
    })
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || b.units - a.units);

  return { holdings, totals: totalsOf(holdings) };
}

/** Totals over any set of holdings: the whole portfolio, or one class. */
export function totalsOf(holdings: Holding[]): PortfolioTotals {
  let value = 0n;
  let cash = 0n;
  let invested = 0n;
  let unrealised = 0n;
  let realised = 0n;
  let excludedCount = 0;
  let excludedNoValueCount = 0;
  let unpricedCount = 0;
  let valueOnlyCount = 0;
  let awaitingCasCount = 0;
  let estimatedPaise = 0n;
  let estimatedCount = 0;
  let xirrComputable = true;
  const flows: CashFlow[] = [];
  let dayAmount = 0n;
  let dayBase = 0n;
  let daySince: string | null = null;

  for (const h of holdings) {
    if (h.isCash) {
      if (h.value !== null) cash += toPaise(h.value);
      continue;
    }
    if (h.value !== null) value += toPaise(h.value);
    if (h.dayChange) {
      dayAmount += toPaise(h.dayChange.amount);
      dayBase += toPaise(h.dayChange.base);
      if (daySince === null || h.dayChange.since < daySince) daySince = h.dayChange.since;
    }
    const unpriced = h.held && h.value === null;
    if (h.valueOnly) {
      valueOnlyCount += 1;
      continue;
    }
    if (h.incompleteHistory) {
      excludedCount += 1;
      if (h.held && (h.unitsUnknown || (h.kind === 'fd' && h.fd === null))) excludedNoValueCount += 1;
      continue;
    }
    if (h.awaitingCas) {
      awaitingCasCount += 1;
      continue;
    }
    if (unpriced) unpricedCount += 1;
    if (h.estimated) {
      estimatedPaise += toPaise(h.estimated.amount);
      estimatedCount += h.estimated.count;
    }
    if (!unpriced) invested += toPaise(h.invested);
    realised += toPaise(h.realisedGain);
    if (h.unrealisedGain !== null) unrealised += toPaise(h.unrealisedGain);
    flows.push(...h.flows);
    if (h.held) {
      if (h.value === null || h.valueDate === null) xirrComputable = false;
      else flows.push({ date: h.valueDate, amount: h.value });
    }
  }

  return {
    value: rupees(value),
    cash: rupees(cash),
    netWorth: rupees(value + cash),
    valueOnlyCount,
    invested: rupees(invested),
    unrealisedGain: rupees(unrealised),
    realisedGain: rupees(realised),
    xirr: xirrComputable ? xirr(flows) : null,
    excludedCount,
    excludedNoValueCount,
    awaitingCasCount,
    estimatedAmount: rupees(estimatedPaise),
    estimatedCount,
    unpricedCount,
    dayChange: daySince === null ? null : { amount: rupees(dayAmount), base: rupees(dayBase), since: daySince },
  };
}

/** The holdings still held that moved most since their previous price, by rupees. */
export function topMovers<H extends Holding>(holdings: H[], count = 3): { gainers: H[]; losers: H[] } {
  const moved = holdings.filter((h) => h.held && h.dayChange && Math.abs(h.dayChange.amount) >= 1);
  const by = (h: H) => h.dayChange!.amount;
  return {
    gainers: moved.filter((h) => by(h) > 0).sort((a, b) => by(b) - by(a)).slice(0, count),
    losers: moved.filter((h) => by(h) < 0).sort((a, b) => by(a) - by(b)).slice(0, count),
  };
}

/** Days from the first counted flow to the valuation date (or, once sold, the last flow).
 *  An XIRR over less than a year annualises a short run and can overstate it. */
export function xirrSpanDays(holdings: Holding[]): number | null {
  let first: string | null = null;
  let last: string | null = null;
  for (const h of holdings) {
    if (h.isCash || h.valueOnly || h.incompleteHistory) continue;
    for (const f of h.flows) {
      if (first === null || f.date < first) first = f.date;
      if (last === null || f.date > last) last = f.date;
    }
    if (h.held && h.valueDate && (last === null || h.valueDate > last)) last = h.valueDate;
  }
  return first && last ? dayNumber(last) - dayNumber(first) : null;
}
