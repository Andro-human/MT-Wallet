import {
  computePortfolio,
  type AssetInfo,
  type Holding,
  type LatestPrice,
  type LedgerTxn,
  type UnitObservation,
} from './investmentMath';

/** One stored price per asset per month: the month's last. */
export interface MonthPrice {
  assetId: string;
  /** yyyy-MM */
  month: string;
  /** yyyy-MM-dd */
  date: string;
  price: number | string;
  currency: string;
}

export interface FxPoint {
  currency: string;
  /** yyyy-MM-dd */
  date: string;
  inrPerUnit: number | string;
}

export interface HistoryMonth {
  /** yyyy-MM */
  month: string;
  /** yyyy-MM-dd, the month's last day. */
  date: string;
  holdings: Holding[];
  /** Held at month-end with no price yet: valued at invested. */
  estimated: Set<string>;
}

export interface HistoryPoint {
  /** yyyy-MM-dd */
  date: string;
  value: number;
  invested: number;
  estimated: boolean;
}

export function monthEndOf(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** The latest rate on or before `date`, from points sorted by date. */
function rateOn(points: FxPoint[], date: string): FxPoint | null {
  let best: FxPoint | null = null;
  for (const p of points) {
    if (p.date > date) break;
    best = p;
  }
  return best;
}

/** The portfolio as it stood at each month-end, from the first trade's month to `lastMonth`.
 *  Each month runs `computePortfolio` on ledger rows dated on or before its last day,
 *  with each asset's latest month-end price up to then, so a month without a price
 *  carries the previous one forward. */
export function portfolioHistory(input: {
  assets: AssetInfo[];
  transactions: LedgerTxn[];
  observations: UnitObservation[];
  monthPrices: MonthPrice[];
  fx: FxPoint[];
  /** yyyy-MM, inclusive. */
  lastMonth: string;
}): HistoryMonth[] {
  if (input.transactions.length === 0) return [];
  const txns = [...input.transactions].sort((a, b) => a.date.localeCompare(b.date));
  const fxByCurrency = new Map<string, FxPoint[]>();
  for (const p of input.fx) {
    const list = fxByCurrency.get(p.currency) ?? [];
    list.push(p);
    fxByCurrency.set(p.currency, list);
  }
  for (const list of fxByCurrency.values()) list.sort((a, b) => a.date.localeCompare(b.date));
  const pricesByAsset = new Map<string, MonthPrice[]>();
  for (const p of input.monthPrices) {
    const list = pricesByAsset.get(p.assetId) ?? [];
    list.push(p);
    pricesByAsset.set(p.assetId, list);
  }
  for (const list of pricesByAsset.values()) list.sort((a, b) => a.month.localeCompare(b.month));

  const out: HistoryMonth[] = [];
  let upTo = 0;
  for (let month = txns[0].date.slice(0, 7); month <= input.lastMonth; month = nextMonth(month)) {
    const date = monthEndOf(month);
    while (upTo < txns.length && txns[upTo].date <= date) upTo++;

    const prices: LatestPrice[] = [];
    for (const [assetId, list] of pricesByAsset) {
      let latest: MonthPrice | null = null;
      for (const p of list) {
        if (p.month > month) break;
        latest = p;
      }
      if (!latest) continue;
      const foreign = latest.currency !== 'INR';
      const rate = foreign ? rateOn(fxByCurrency.get(latest.currency) ?? [], latest.date) : null;
      prices.push({
        assetId,
        date: latest.date,
        price: latest.price,
        currency: latest.currency,
        inrPerUnit: rate?.inrPerUnit ?? null,
        rateDate: rate?.date ?? null,
      });
    }

    const portfolio = computePortfolio({
      asOf: date,
      assets: input.assets,
      transactions: txns.slice(0, upTo),
      prices,
      observations: input.observations.filter((o) => o.asOf <= date),
    });
    const estimated = new Set(
      portfolio.holdings
        .filter((h) => h.kind === 'units' && h.held && h.value === null && h.invested !== null)
        .map((h) => h.assetId),
    );
    out.push({ month, date, holdings: portfolio.holdings, estimated });
  }
  return out;
}

/** In both chart lines: not bank cash, not a balance alone, not an incomplete history, not awaiting a CAS. */
export const counts = (h: Holding) => !h.isCash && !h.valueOnly && !h.incompleteHistory && !h.awaitingCas;

/** Assets out of the chart lines today. They stay out of every month-end too, or a line would
 *  carry a holding's past value and then drop as it leaves. */
export function leftOutToday(holdings: Holding[]): Set<string> {
  return new Set(holdings.filter((h) => !counts(h)).map((h) => h.assetId));
}

/** Held with no price yet: drawn at invested, as a month-end without a price is. */
export function unpricedOf(holdings: Holding[]): Set<string> {
  return new Set(holdings.filter((h) => h.kind === 'units' && h.held && h.value === null && h.invested !== null).map((h) => h.assetId));
}

/** Current value and invested value of the selected holdings. Bank cash, value-only
 *  balances and incomplete histories are left out of both, so the gap is the returns. */
export function pointOf(
  date: string,
  holdings: Holding[],
  select: (h: Holding) => boolean,
  estimated: Set<string> = new Set(),
): HistoryPoint {
  let value = 0;
  let invested = 0;
  let isEstimate = false;
  for (const h of holdings) {
    if (!select(h) || !counts(h)) continue;
    invested += h.invested ?? 0;
    if (h.value !== null) value += h.value;
    else if (estimated.has(h.assetId)) {
      value += h.invested ?? 0;
      isEstimate = true;
    }
  }
  return { date, value: Math.round(value * 100) / 100, invested: Math.round(invested * 100) / 100, estimated: isEstimate };
}

/** The selection's month-end points, then today's; leading months with nothing held are dropped. */
export function seriesOf(
  history: HistoryMonth[],
  select: (h: Holding) => boolean,
  today: { date: string; holdings: Holding[] } | null,
): HistoryPoint[] {
  const out = today ? leftOutToday(today.holdings) : new Set<string>();
  const chosen = (h: Holding) => select(h) && !out.has(h.assetId);
  const points = history.map((m) => pointOf(m.date, m.holdings, chosen, m.estimated));
  if (today) points.push(pointOf(today.date, today.holdings, chosen, unpricedOf(today.holdings)));
  const first = points.findIndex((p) => p.value !== 0 || p.invested !== 0);
  return first < 0 ? [] : points.slice(first);
}

/** Holdings that would be drawn but are left out for incomplete history or a value-only balance. */
export function leftOutCount(holdings: Holding[], select: (h: Holding) => boolean): number {
  return holdings.filter((h) => select(h) && !h.isCash && (h.valueOnly || h.incompleteHistory || !!h.awaitingCas)).length;
}

/** What a net worth point is made of. */
export interface WorthBreakdown {
  investments: number;
  bank: number;
  dues: number;
  /** Returns on the investments that have a cost: current value less invested value. */
  returns: number;
}

/** A point on either chart. For net worth, `invested` is net worth at cost: the same
 *  sum with investments at what was paid, so the gap between the lines is the returns. */
export interface ChartPoint {
  date: string;
  value: number;
  invested: number | null;
  estimated: boolean;
  breakdown?: WorthBreakdown;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function worthOf(holdings: Holding[], estimated: Set<string>, leftOut: Set<string>) {
  let investments = 0;
  let bank = 0;
  let returns = 0;
  let isEstimate = false;
  let hasCash = false;
  for (const h of holdings) {
    if (h.value !== null) {
      if (h.isCash) {
        bank += h.value;
        hasCash = true;
      } else {
        investments += h.value;
        if (counts(h) && !leftOut.has(h.assetId) && h.invested !== null) returns += h.value - h.invested;
      }
    } else if (estimated.has(h.assetId)) {
      investments += h.invested ?? 0;
      isEstimate = true;
    }
  }
  return { investments, bank, returns, estimated: isEstimate, hasCash };
}

/** Net worth at each month-end and today: every holding, bank cash included, less that month's card dues.
 *  `bankFrom` is the first point with a bank balance on record. */
export function netWorthSeries(
  history: HistoryMonth[],
  today: { date: string; holdings: Holding[]; dues: number },
  duesByMonth: Map<string, number>,
): { points: ChartPoint[]; bankFrom: string | null } {
  const points: ChartPoint[] = [];
  let bankFrom: string | null = null;
  const push = (date: string, w: ReturnType<typeof worthOf>, dues: number) => {
    if (w.hasCash && bankFrom === null) bankFrom = date;
    const value = round2(w.investments + w.bank - dues);
    points.push({
      date,
      value,
      invested: round2(value - w.returns),
      estimated: w.estimated,
      breakdown: { investments: round2(w.investments), bank: round2(w.bank), dues: round2(dues), returns: round2(w.returns) },
    });
  };
  const leftOut = leftOutToday(today.holdings);
  for (const m of history) push(m.date, worthOf(m.holdings, m.estimated, leftOut), duesByMonth.get(m.month) ?? 0);
  push(today.date, worthOf(today.holdings, unpricedOf(today.holdings), leftOut), today.dues);
  const first = points.findIndex((p) => p.value !== 0);
  return { points: first < 0 ? [] : points.slice(first), bankFrom };
}

/** Change from the first point shown to the last: in value, in invested, and in returns (the gap). */
export function periodChange(points: ChartPoint[]): {
  from: string;
  value: number;
  /** Relative to the first value; null when that was not positive. */
  valuePct: number | null;
  invested: number | null;
  returns: number | null;
} | null {
  if (points.length < 2) return null;
  const a = points[0];
  const b = points[points.length - 1];
  const withCost = a.invested !== null && b.invested !== null;
  return {
    from: a.date,
    value: round2(b.value - a.value),
    valuePct: a.value > 0 ? (b.value - a.value) / a.value : null,
    invested: withCost ? round2(b.invested! - a.invested!) : null,
    returns: withCost ? round2(b.value - b.invested! - (a.value - a.invested!)) : null,
  };
}
