import type { BenchmarkKey } from './benchmarkMath';
import type { FundPeerGroup, FundPerformance } from '@/hooks/useInvestments';

export type Verdict = 'out' | 'inline' | 'under';

/** Passive peers track one index, so a gap beyond this is cost or tracking, not skill. */
export const PASSIVE_BAND = 0.005;

/** Active categories: top quartile out-performs, bottom quartile under-performs. Index trackers:
 *  in line unless the gap to the median passes PASSIVE_BAND. Null without enough peers. */
export function verdictOf(
  cagr: number | null,
  group:
    | {
        passive: boolean;
        median: number | null;
        q1: number | null;
        q3: number | null;
      }
    | null
    | undefined,
): Verdict | null {
  if (cagr === null || !group || group.median === null) return null;
  if (group.passive) {
    const gap = cagr - group.median;
    return gap > PASSIVE_BAND ? 'out' : gap < -PASSIVE_BAND ? 'under' : 'inline';
  }
  if (group.q1 === null || group.q3 === null) return null;
  return cagr >= group.q3 ? 'out' : cagr <= group.q1 ? 'under' : 'inline';
}

/** Each peer group's or category's index. Keys mirror the backend's fundPeers peer keys. */
const BY_PEER_KEY: Record<string, BenchmarkKey | null> = {
  large_cap: 'nifty50',
  mid_cap: 'midcap150',
  small_cap: 'smallcap250',
  large_mid_cap: 'nifty500',
  multi_cap: 'nifty500',
  flexi_cap: 'nifty500',
  focused: 'nifty500',
  value: 'nifty500',
  contra: 'nifty500',
  dividend_yield: 'nifty500',
  elss: 'nifty500',
  sectoral: 'nifty500',
  'sectoral:technology': 'niftyit',
  'index:nifty_50': 'nifty50',
  'index:nifty_50_equal_weight': 'nifty50',
  'index:nifty_50_value_20': 'nifty50',
  'index:nifty_100': 'nifty50',
  'index:sensex': 'nifty50',
  'index:nifty_next_50': 'nifty500',
  'index:sensex_next_50': 'nifty500',
  'index:nifty_200': 'nifty500',
  'index:nifty_500': 'nifty500',
  'index:nifty_bank': 'nifty500',
  'index:nifty_midcap_150': 'midcap150',
  'index:nifty_midcap_50': 'midcap150',
  'index:nifty_midcap_100': 'midcap150',
  'index:nifty_smallcap_250': 'smallcap250',
  'index:nifty_it': 'niftyit',
  'index:nasdaq_100': 'nasdaq100',
  'index:s_p_500': 'sp500',
  'index:gold': 'gold',
  'index:gold_mining': null,
  'index:silver': null,
};

const words = (s: string) =>
  ` ${s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;
const has = (text: string, phrase: string) => text.includes(` ${phrase} `);
const FOREIGN = [
  'nasdaq',
  's p',
  'nyse',
  'fang',
  'mafang',
  'hang seng',
  'hngsngbees',
  'us',
  'global',
  'world',
  'international',
  'overseas',
  'china',
  'japan',
  'taiwan',
  'europe',
];
const NOT_EQUITY = [
  'silver',
  'silverbees',
  'liquid',
  'liquidbees',
  'bond',
  'gilt',
  'debt',
  'money market',
  'overnight',
  'g sec',
  'gsec',
  'bharat bond',
];

/** The index an exchange-traded fund tracks, read from its name and ticker; undefined when it names none. */
function etfIndex(text: string): BenchmarkKey | null | undefined {
  if (NOT_EQUITY.some((w) => has(text, w))) return null;
  if (has(text, 'gold') || has(text, 'goldbees')) return 'gold';
  if (has(text, 'nasdaq 100') || has(text, 'mon100') || has(text, 'n100')) return 'nasdaq100';
  if (has(text, 's p 500')) return 'sp500';
  if (FOREIGN.some((w) => has(text, w))) return null;
  if (has(text, 'nifty it') || has(text, 'itbees')) return 'niftyit';
  if (has(text, 'smallcap 250')) return 'smallcap250';
  if (['midcap 150', 'midcap 100', 'midcap 50', 'midcap', 'mid150'].some((w) => has(text, w))) return 'midcap150';
  if (has(text, 'nifty next 50') || has(text, 'junior') || has(text, 'juniorbees')) return 'nifty500';
  if (has(text, 'nifty 50') || has(text, 'niftybees') || has(text, 'nifty bees') || has(text, 'sensex')) return 'nifty50';
  return undefined;
}

const isEtf = (text: string) => ['etf', 'bees', 'ietf'].some((w) => has(text, w)) || /bees /.test(text);

/** The index a holding is compared against by default, by what it holds rather than how it was bought.
 *  Null means no fair index: it counts at its actual value on both lines. */
export function benchmarkFor(
  asset: { asset_class: string; name: string; ticker: string | null },
  fund?: { category: string; peer_key: string; scheme_name?: string } | null,
): BenchmarkKey | null {
  const text = words(`${asset.name} ${asset.ticker ?? ''}`);
  if (asset.asset_class === 'us_stock')
    return has(text, 'nasdaq 100') || has(text, 'qqq') || has(text, 'qqqm') ? 'nasdaq100' : 'sp500';
  if (asset.asset_class === 'in_stock') {
    if (!isEtf(text)) return 'nifty500';
    const index = etfIndex(text);
    return index === undefined ? 'nifty500' : index;
  }
  if (asset.asset_class !== 'mutual_fund' || !fund) return null;
  if (fund.peer_key in BY_PEER_KEY) return BY_PEER_KEY[fund.peer_key];
  if (fund.peer_key.startsWith('sectoral:')) return 'nifty500';
  if (fund.peer_key.startsWith('unranked:')) {
    if (fund.category === 'index_equity') {
      const index = etfIndex(words(fund.scheme_name ?? asset.name));
      return index === undefined ? 'nifty500' : index;
    }
    return BY_PEER_KEY[fund.category] ?? null;
  }
  return null;
}

export type FundPeriod = '1Y' | '3Y' | '5Y';
const CAGR: Record<FundPeriod, 'cagr_1y' | 'cagr_3y' | 'cagr_5y'> = {
  '1Y': 'cagr_1y',
  '3Y': 'cagr_3y',
  '5Y': 'cagr_5y',
};
const PCT: Record<FundPeriod, 'pct_1y' | 'pct_3y' | 'pct_5y'> = {
  '1Y': 'pct_1y',
  '3Y': 'pct_3y',
  '5Y': 'pct_5y',
};

export interface FundComparison {
  verdict: Verdict | null;
  cagr: number | null;
  ownCagr: number | null;
  group: FundPeerGroup | null;
  percentile: number | null;
  viaDirect: boolean;
}

/** One fund's standing for a period, or null pieces where there is no fair comparison. */
export function compareFund(perf: FundPerformance | undefined, period: FundPeriod): FundComparison {
  const group = perf?.groups.find((g) => g.period === period) ?? null;
  const ranked = perf?.ranked ?? null;
  const cagr = ranked ? ranked[CAGR[period]] : null;
  return {
    verdict: verdictOf(cagr, group),
    cagr,
    ownCagr: perf ? perf.own[CAGR[period]] : null,
    group,
    percentile: ranked ? ranked[PCT[period]] : null,
    viaDirect: !!perf && !perf.own.peer_member && !!ranked,
  };
}
