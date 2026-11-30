/** Holdings derived from the asset ledger. See PLAN-investments.md, "Definitions".
 *
 *  Everything here is pure and nothing it returns is stored. Money is summed in
 *  integer paise and units in integers scaled by 1e8 (BigInt, because a cost
 *  times a unit count overflows 2^53); floats appear only at the edges and
 *  inside the XIRR solver, which produces a rate, not a sum.
 */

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
  | 'fee';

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

export interface Holding {
  assetId: string;
  units: number;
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
}

export interface PortfolioTotals {
  /** Every priced holding, including ones with incomplete history. */
  value: number;
  invested: number;
  unrealisedGain: number;
  realisedGain: number;
  xirr: number | null;
  /** Holdings left out of invested, gains and XIRR for incomplete history. */
  excludedCount: number;
  /** Holdings with units but no price: absent from value and unrealised gain. */
  unpricedCount: number;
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

// Lots are kept per account_ref: a redemption from one folio cannot consume
// units bought in another.
function walkAccount(txns: LedgerTxn[], amountOf: AmountOf): AccountResult {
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
        if (shortfall > UNIT_TOLERANCE_SCALED) out.incomplete = true;
        out.realised += proceeds - cost;
      }
      if (proceeds !== 0n) out.flows.push({ date: t.date, paise: proceeds });
    } else if (t.type === 'dividend_payout') {
      const paid = abs(amount);
      out.dividends += paid;
      if (paid !== 0n) out.flows.push({ date: t.date, paise: paid });
    } else if (t.type === 'reversal') {
      if (units < 0n) {
        const { shortfall } = consume(out.lots, -units, 'newest');
        if (shortfall > UNIT_TOLERANCE_SCALED) out.incomplete = true;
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
): boolean {
  const target = toUnits(observed.units);
  for (let back = 0; back <= observed.lagDays; back++) {
    const cut = shiftDate(observed.asOf, -back);
    const units = txns.reduce((sum, t) => (t.date <= cut ? sum + toUnits(t.units) : sum), 0n);
    if (abs(units - target) <= UNIT_TOLERANCE_SCALED) return true;
  }
  return false;
}

/** One asset's holding from its own ledger rows (every row must share assetId). */
const FX_DECIMALS = 8;
const isRupee = (currency: string | null | undefined) => !currency || currency === 'INR';
const rupeeAmount: AmountOf = (t) =>
  toPaise(t.amountInr !== null && t.amountInr !== undefined && t.amountInr !== '' ? t.amountInr : t.amount);
const nativeAmount: AmountOf = (t) => toPaise(t.amount);

function walkAll(byAccount: Map<string, LedgerTxn[]>, amountOf: AmountOf) {
  let invested = 0n;
  let realised = 0n;
  let dividends = 0n;
  let charges = 0n;
  let incomplete = false;
  const flows: { date: string; paise: bigint }[] = [];
  for (const accountTxns of byAccount.values()) {
    const r = walkAccount(accountTxns, amountOf);
    invested += r.lots.reduce((s, l) => s + l.cost, 0n);
    realised += r.realised;
    dividends += r.dividends;
    charges += r.charges;
    incomplete = incomplete || r.incomplete;
    flows.push(...r.flows);
  }
  flows.sort((a, b) => a.date.localeCompare(b.date));
  return { invested, realised, dividends, charges, incomplete, flows };
}

export function computeHolding(
  assetId: string,
  txns: LedgerTxn[],
  price: LatestPrice | null,
  observations: UnitObservation[] = [],
): Holding {
  const byAccount = new Map<string, LedgerTxn[]>();
  let unitsScaled = 0n;
  for (const t of txns) {
    unitsScaled += toUnits(t.units);
    const list = byAccount.get(t.accountRef) ?? [];
    list.push(t);
    byAccount.set(t.accountRef, list);
  }

  const inr = walkAll(byAccount, rupeeAmount);
  const { invested, realised, dividends, charges, incomplete } = inr;
  const flows: CashFlow[] = inr.flows.map((f) => ({ date: f.date, amount: rupees(f.paise) }));

  const held = unitsScaled > UNIT_TOLERANCE_SCALED;
  const nativeCurrency = txns.find((t) => !isRupee(t.currency))?.currency ?? price?.currency ?? 'INR';
  const priceInRupees = price !== null && isRupee(price.currency);
  const fxScaled =
    price === null || priceInRupees ? null : toScaled(price.inrPerUnit ?? null, FX_DECIMALS) || null;
  const nativeValuePaise =
    price === null
      ? null
      : divRound(
          unitsScaled * toScaled(price.price, PRICE_DECIMALS),
          10n ** BigInt(UNIT_DECIMALS + PRICE_DECIMALS - MONEY_DECIMALS),
        );
  // A foreign price with no exchange rate has no rupee value: it is left out
  // rather than added to rupee totals as if it were rupees.
  const valuePaise =
    price === null
      ? null
      : priceInRupees
        ? nativeValuePaise
        : fxScaled === null
          ? null
          : divRound(
              unitsScaled * toScaled(price.price, PRICE_DECIMALS) * fxScaled,
              10n ** BigInt(UNIT_DECIMALS + PRICE_DECIMALS + FX_DECIMALS - MONEY_DECIMALS),
            );

  let native: NativeFigures | null = null;
  if (!isRupee(nativeCurrency)) {
    const n = walkAll(byAccount, nativeAmount);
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

  const observed = latestObservedUnits(observations);

  return {
    assetId,
    units: unitsNumber(unitsScaled),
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
    unitsMismatch: observed !== null && !agreesWithObservation(txns, observed),
    flows,
  };
}

/** Every asset's holding plus portfolio totals. Assets with incomplete history
 *  count toward value only. */
export function computePortfolio(input: {
  transactions: LedgerTxn[];
  prices: LatestPrice[];
  observations?: UnitObservation[];
}): Portfolio {
  const txnsByAsset = new Map<string, LedgerTxn[]>();
  for (const t of input.transactions) {
    const list = txnsByAsset.get(t.assetId) ?? [];
    list.push(t);
    txnsByAsset.set(t.assetId, list);
  }
  const priceByAsset = new Map(input.prices.map((p) => [p.assetId, p]));
  const obsByAsset = new Map<string, UnitObservation[]>();
  for (const o of input.observations ?? []) {
    const list = obsByAsset.get(o.assetId) ?? [];
    list.push(o);
    obsByAsset.set(o.assetId, list);
  }

  const holdings = [...txnsByAsset.entries()]
    .map(([assetId, txns]) =>
      computeHolding(assetId, txns, priceByAsset.get(assetId) ?? null, obsByAsset.get(assetId)),
    )
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || b.units - a.units);

  let value = 0n;
  let invested = 0n;
  let unrealised = 0n;
  let realised = 0n;
  let excludedCount = 0;
  let unpricedCount = 0;
  let xirrComputable = true;
  const flows: CashFlow[] = [];

  for (const h of holdings) {
    const held = h.units > UNIT_TOLERANCE;
    if (h.value !== null) value += toPaise(h.value);
    if (held && h.value === null) unpricedCount += 1;
    if (h.incompleteHistory) {
      excludedCount += 1;
      continue;
    }
    invested += toPaise(h.invested);
    realised += toPaise(h.realisedGain);
    if (h.unrealisedGain !== null) unrealised += toPaise(h.unrealisedGain);
    flows.push(...h.flows);
    if (held) {
      if (h.value === null || h.priceDate === null) xirrComputable = false;
      else flows.push({ date: h.priceDate, amount: h.value });
    }
  }

  return {
    holdings,
    totals: {
      value: rupees(value),
      invested: rupees(invested),
      unrealisedGain: rupees(unrealised),
      realisedGain: rupees(realised),
      xirr: xirrComputable ? xirr(flows) : null,
      excludedCount,
      unpricedCount,
    },
  };
}
