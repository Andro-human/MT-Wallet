import { describe, it, expect } from 'vitest';
import { benchmarkFor, verdictOf } from '@/lib/fundVerdict';

describe('fund verdict', () => {
  const active = { passive: false, median: 0.15, q1: 0.12, q3: 0.18 };
  it('uses quartiles for active funds', () => {
    expect(verdictOf(0.19, active)).toBe('out');
    expect(verdictOf(0.15, active)).toBe('inline');
    expect(verdictOf(0.11, active)).toBe('under');
    expect(verdictOf(null, active)).toBeNull();
    expect(verdictOf(0.2, { passive: false, median: null, q1: null, q3: null })).toBeNull();
  });
  it('allows index trackers half a percentage point either side', () => {
    const passive = { passive: true, median: 0.1, q1: 0.099, q3: 0.101 };
    expect(verdictOf(0.104, passive)).toBe('inline');
    expect(verdictOf(0.106, passive)).toBe('out');
    expect(verdictOf(0.094, passive)).toBe('under');
  });
});

describe('benchmark for a holding', () => {
  const fund = (peer_key: string, category = peer_key.split(':')[0], scheme_name?: string) =>
    benchmarkFor({ asset_class: 'mutual_fund', name: scheme_name ?? 'Example Fund', ticker: null }, { category, peer_key, scheme_name });
  const stock = (name: string, ticker: string, asset_class = 'in_stock') => benchmarkFor({ asset_class, name, ticker });

  it("maps every peer key the backend produces to its category's index, or to none", () => {
    const expected: Record<string, string | null> = {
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
      'sectoral:technology': 'niftyit',
      'sectoral:banking_financial': 'nifty500',
      'sectoral:healthcare': 'nifty500',
      'sectoral:infrastructure': 'nifty500',
      'sectoral:consumption': 'nifty500',
      'sectoral:manufacturing': 'nifty500',
      'sectoral:psu': 'nifty500',
      'sectoral:energy': 'nifty500',
      'sectoral:mnc': 'nifty500',
      'sectoral:esg': 'nifty500',
      'index:nifty_50_equal_weight': 'nifty50',
      'index:nifty_50_value_20': 'nifty50',
      'index:nifty_next_50': 'nifty500',
      'index:nifty_midcap_150': 'midcap150',
      'index:nifty_smallcap_250': 'smallcap250',
      'index:nifty_midcap_50': 'midcap150',
      'index:nifty_midcap_100': 'midcap150',
      'index:nifty_500': 'nifty500',
      'index:nifty_100': 'nifty50',
      'index:nifty_200': 'nifty500',
      'index:nifty_bank': 'nifty500',
      'index:nifty_it': 'niftyit',
      'index:nifty_50': 'nifty50',
      'index:sensex_next_50': 'nifty500',
      'index:sensex': 'nifty50',
      'index:nasdaq_100': 'nasdaq100',
      'index:s_p_500': 'sp500',
      'index:silver': null,
      'index:gold_mining': null,
      'index:gold': 'gold',
      arbitrage: null,
      balanced_advantage: null,
      aggressive_hybrid: null,
      liquid: null,
      gilt: null,
      'index:some_future_index': null,
    };
    for (const [key, want] of Object.entries(expected)) expect([key, fund(key)]).toEqual([key, want]);
  });

  it('reads an unranked fund by its category, and an unranked index fund by its name', () => {
    expect(fund('unranked:sectoral', 'sectoral')).toBe('nifty500');
    expect(fund('unranked:mid_cap', 'mid_cap')).toBe('midcap150');
    expect(fund('unranked:fof_domestic', 'fof_domestic')).toBeNull();
    expect(fund('unranked:index_equity', 'index_equity', 'Example Nifty Alpha 50 Index Fund')).toBe('nifty500');
    expect(fund('unranked:index_equity', 'index_equity', 'Example NYSE FANG+ Index Fund')).toBeNull();
    expect(benchmarkFor({ asset_class: 'mutual_fund', name: 'Example', ticker: null }, null)).toBeNull();
  });

  it('compares shares with the Nifty 500, and an ETF held as a stock with its own index', () => {
    expect(stock('Example Goldfields Industries', 'EXGOLDF')).toBe('nifty500');
    expect(stock('Example Bondada Engineering', 'EXBOND')).toBe('nifty500');
    expect(stock('Example Silver Touch Technologies', 'EXSILV')).toBe('nifty500');
    expect(stock('Example Gold ETF', 'EXGOLD')).toBe('gold');
    expect(stock('Example ETF Gold BeES', 'GOLDBEES')).toBe('gold');
    expect(stock('Example Silver ETF', 'EXSILVER')).toBeNull();
    expect(stock('Example Liquid ETF', 'LIQUIDBEES')).toBeNull();
    expect(stock('Example ETF Nifty BeES', 'NIFTYBEES')).toBe('nifty50');
    expect(stock('Example Nifty IT ETF', 'EXIT')).toBe('niftyit');
    expect(stock('Example Nasdaq 100 ETF', 'MON100')).toBe('nasdaq100');
    expect(stock('Example NYSE FANG+ ETF', 'MAFANG')).toBeNull();
    expect(stock('Example Nifty Midcap 150 ETF', 'EXMID')).toBe('midcap150');
    expect(stock('Example CPSE ETF', 'EXCPSE')).toBe('nifty500');
  });

  it('compares US shares with the S&P 500, Nasdaq 100 trackers with the Nasdaq 100, and crypto with nothing', () => {
    expect(stock('Example Corp', 'EX', 'us_stock')).toBe('sp500');
    expect(stock('Invesco QQQ Trust', 'QQQ', 'us_stock')).toBe('nasdaq100');
    expect(benchmarkFor({ asset_class: 'crypto', name: 'Example', ticker: 'EX' })).toBeNull();
  });
});
