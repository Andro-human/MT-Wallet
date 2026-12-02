import { useMemo } from 'react';
import { useQueries, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';
import { useProfile } from './useProfile';
import { latestSmsBalances, smsIsNewer, type AccountAlias, type SmsBalance, type SmsBalanceRow } from '@/lib/smsBalance';
import {
  computePortfolio,
  type AssetTxnType,
  type Holding,
  type LedgerTxn,
  totalsOf,
  type PortfolioTotals,
} from '@/lib/investmentMath';
import { portfolioHistory, type FxPoint, type HistoryMonth, type MonthPrice } from '@/lib/investmentHistory';
import type { BenchmarkKey, BenchmarkPrice } from '@/lib/benchmarkMath';
import { cdslCheck, type CdslFund, type CdslHoldingRow } from '@/lib/cdslCheck';
import { cdslEstimates, type CdslMovementRecord, type EstimateFund } from '@/lib/cdslEstimates';
import type { AwaitingCas } from '@/lib/investmentMath';

const KEY = 'investments';
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL;
const PAGE_SIZE = 1000;

// The investments tables are absent from the generated Supabase types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export interface AssetRow {
  id: string;
  asset_class: string;
  name: string;
  identity_key: string;
  isin: string | null;
  amfi_code: string | null;
  ticker: string | null;
  exchange: string | null;
  currency: string;
  terms: Record<string, unknown> | null;
}

export interface AssetTransactionRow {
  id: string;
  asset_id: string;
  account_ref: string;
  txn_date: string;
  txn_type: AssetTxnType;
  raw_type: string | null;
  description: string | null;
  units: number | null;
  price: number | null;
  amount: number | null;
  currency: string;
  fx_rate: number | null;
  fx_rate_date: string | null;
  amount_inr: number | null;
  source_kind: string;
  created_at: string;
  /** Present only on rows estimated from a CDSL statement, which are never stored. */
  estimated?: { creditDate: string; navDate: string };
}

export interface ObservationRow {
  asset_id: string;
  account_ref: string;
  as_of: string;
  units: number | null;
  value: number | null;
  source_kind: string;
  created_at?: string | null;
}

interface LatestPriceRow {
  asset_id: string;
  price_date: string;
  price: number;
  currency: string;
  source: string;
}

export interface StatementImportRow {
  id: string;
  source_kind: string;
  period_start: string | null;
  period_end: string;
  rows_added: number;
  rows_skipped: number;
  created_at: string;
}

interface FxRateRow {
  currency: string;
  rate_date: string;
  inr_per_unit: number;
}

interface DepositoryHoldingRow {
  import_id: string;
  period_end: string;
  account_ref: string;
  isin: string;
  name: string;
  security_type: string;
  units: number;
}

interface DepositoryMovementRow {
  import_id: string;
  account_ref: string;
  isin: string;
  row_ordinal: number;
  txn_date: string;
  units: number;
  closing_units: number;
  kind: CdslMovementRecord['kind'];
  nav: number | null;
  nav_date: string | null;
}

interface InvestmentData {
  assets: AssetRow[];
  transactions: AssetTransactionRow[];
  observations: ObservationRow[];
  prices: LatestPriceRow[];
  recentPrices: Omit<LatestPriceRow, 'source'>[];
  fxRates: FxRateRow[];
  imports: StatementImportRow[];
  smsBalances: SmsBalanceRow[];
  accountAliases: AccountAlias[];
  depositoryHoldings: DepositoryHoldingRow[];
  depositoryMovements: DepositoryMovementRow[];
}

/** The latest rate published on or before `date`, else the oldest one held. */
function rateFor(rates: FxRateRow[], currency: string, date: string): FxRateRow | null {
  let best: FxRateRow | null = null;
  let oldest: FxRateRow | null = null;
  for (const r of rates) {
    if (r.currency !== currency) continue;
    if (!oldest || r.rate_date < oldest.rate_date) oldest = r;
    if (r.rate_date <= date && (!best || r.rate_date > best.rate_date)) best = r;
  }
  return best ?? oldest;
}

// Client selects stop silently at 1000 rows, so every unbounded read pages.
// `build` must return a fresh, fully ordered query each call.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchAll<T>(build: () => any): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await build().range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    all.push(...(data as T[]));
    if (data.length < PAGE_SIZE) break;
  }
  return all;
}

const smsObservation = (assetId: string, sms: SmsBalance): ObservationRow => ({
  asset_id: assetId,
  account_ref: '',
  as_of: sms.date,
  units: null,
  value: sms.value,
  source_kind: 'sms',
  created_at: sms.at,
});

/** Newest first. Empty rather than failing, so the page still loads if the column is missing. */
async function fetchSmsBalances(userId: string): Promise<SmsBalanceRow[]> {
  try {
    const { data, error } = await db
      .from('transactions')
      .select('id, transacted_at, account_last4, bank_name, available_balance')
      .eq('user_id', userId)
      .not('available_balance', 'is', null)
      .order('transacted_at', { ascending: false })
      .limit(500);
    return error ? [] : ((data ?? []) as SmsBalanceRow[]);
  } catch {
    return [];
  }
}

/** The Bank Accounts page's merges; empty rather than failing. */
async function fetchAccountAliases(userId: string): Promise<AccountAlias[]> {
  try {
    const { data, error } = await db
      .from('bank_account_aliases')
      .select('source_bank_name, source_account_last4, target_bank_name, target_account_last4')
      .eq('user_id', userId);
    return error ? [] : ((data ?? []) as AccountAlias[]);
  } catch {
    return [];
  }
}

export interface FundHolding extends Holding {
  asset: AssetRow;
  /** Newest first. */
  ledger: AssetTransactionRow[];
  /** Balance entries (value without units), newest first; an SMS balance has source_kind 'sms'. */
  balances: ObservationRow[];
  /** The newest balance an SMS stated for this bank account. */
  smsBalance: SmsBalance | null;
  /** The value shown is that SMS balance, being newer than any entered by hand. */
  valueFromSms: boolean;
}

export type AssetClassKey = 'mutual_fund' | 'in_stock' | 'us_stock' | 'fd' | 'epf' | 'crypto' | 'bank';

/** URL segment for each class page. */
export const CLASS_SLUG: Record<AssetClassKey, string> = {
  mutual_fund: 'mutual-funds',
  in_stock: 'indian-stocks',
  us_stock: 'us-stocks',
  fd: 'fixed-deposits',
  epf: 'epf',
  crypto: 'crypto',
  bank: 'bank',
};

export interface AssetClassView {
  key: AssetClassKey;
  slug: string;
  label: string;
  holdings: FundHolding[];
  /** Rupees, priced holdings only. */
  value: number;
  /** The same totals as the portfolio's, over this class alone. */
  totals: PortfolioTotals;
  /** Latest period end among imports that feed this class. */
  holdingsAsOf: string | null;
  /** Newest and oldest price date among holdings still held. */
  pricesAsOf: string | null;
  oldestPriceDate: string | null;
}

export interface InvestmentsView {
  holdings: FundHolding[];
  classes: AssetClassView[];
  totals: PortfolioTotals;
  latestImport: StatementImportRow | null;
}

const CLASSES: { key: AssetClassKey; label: string; sources: string[] }[] = [
  { key: 'mutual_fund', label: 'Mutual funds', sources: ['cas_detailed'] },
  { key: 'in_stock', label: 'Indian stocks', sources: ['groww_orders', 'groww_holdings', 'groww_contract_note'] },
  { key: 'us_stock', label: 'US stocks', sources: ['indmoney_trades', 'indmoney_holdings', 'indmoney_email'] },
  { key: 'fd', label: 'Fixed deposits', sources: [] },
  { key: 'epf', label: 'EPF', sources: ['epf_passbook'] },
  { key: 'crypto', label: 'Crypto', sources: ['coindcx_trades'] },
  { key: 'bank', label: 'Bank balances', sources: [] },
];

const toLedgerTxns = (rows: AssetTransactionRow[]): LedgerTxn[] =>
  rows.map((t) => ({
    id: t.id,
    assetId: t.asset_id,
    accountRef: t.account_ref,
    date: t.txn_date,
    type: t.txn_type,
    rawType: t.raw_type,
    units: t.units,
    price: t.price,
    amount: t.amount,
    currency: t.currency,
    amountInr: t.amount_inr,
    estimated: t.estimated,
  }));

const FUND_LEDGER_SOURCE = 'cas_detailed';

interface Estimates {
  rows: AssetTransactionRow[];
  awaiting: Map<string, AwaitingCas>;
}

const estimatesCache = new WeakMap<InvestmentData, Estimates>();

/** Rows estimated from CDSL for funds whose ledger only the detailed CAS writes. */
function estimatesFor(data: InvestmentData): Estimates {
  const cached = estimatesCache.get(data);
  if (cached) return cached;
  const ledgerByAsset = new Map<string, AssetTransactionRow[]>();
  for (const t of data.transactions) ledgerByAsset.set(t.asset_id, [...(ledgerByAsset.get(t.asset_id) ?? []), t]);
  const casAsOf = new Map<string, string>();
  for (const o of data.observations) {
    if (o.source_kind !== FUND_LEDGER_SOURCE) continue;
    const seen = casAsOf.get(o.asset_id);
    if (!seen || o.as_of > seen) casAsOf.set(o.asset_id, o.as_of);
  }
  const funds: EstimateFund[] = data.assets
    .filter((a) => a.asset_class === 'mutual_fund' && a.isin)
    .filter((a) => (ledgerByAsset.get(a.id) ?? []).every((t) => t.source_kind === FUND_LEDGER_SOURCE))
    .map((a) => ({
      assetId: a.id,
      isin: a.isin!,
      ledger: toLedgerTxns(ledgerByAsset.get(a.id) ?? []),
      casAsOf: casAsOf.get(a.id) ?? null,
    }));
  const casEnds = data.imports.filter((i) => i.source_kind === FUND_LEDGER_SOURCE).map((i) => i.period_end).sort();
  const result = cdslEstimates({
    statements: data.imports
      .filter((i) => i.source_kind === 'cdsl_cas' && i.period_start)
      .map((i) => ({ importId: i.id, periodStart: i.period_start!, periodEnd: i.period_end })),
    holdings: data.depositoryHoldings.map((h) => ({
      importId: h.import_id,
      accountRef: h.account_ref,
      isin: h.isin,
      securityType: h.security_type,
      units: h.units,
    })),
    movements: data.depositoryMovements.map((m) => ({
      importId: m.import_id,
      accountRef: m.account_ref,
      isin: m.isin,
      rowOrdinal: m.row_ordinal,
      date: m.txn_date,
      units: m.units,
      closingUnits: m.closing_units,
      kind: m.kind,
      nav: m.nav,
      navDate: m.nav_date,
    })),
    funds,
    latestCasEnd: casEnds[casEnds.length - 1] ?? null,
  });
  const estimates: Estimates = {
    awaiting: result.awaiting,
    rows: result.rows.map((t) => ({
      id: t.id,
      asset_id: t.assetId,
      account_ref: t.accountRef,
      txn_date: t.date,
      txn_type: t.type,
      raw_type: null,
      description: null,
      units: Number(t.units),
      price: t.price === null || t.price === undefined ? null : Number(t.price),
      amount: Number(t.amount),
      currency: 'INR',
      fx_rate: null,
      fx_rate_date: null,
      amount_inr: Number(t.amount),
      source_kind: 'cdsl_estimate',
      created_at: '',
      estimated: t.estimated,
    })),
  };
  estimatesCache.set(data, estimates);
  return estimates;
}

/** The ledger with CDSL estimates merged in, by date. */
const withEstimates = (data: InvestmentData) =>
  [...data.transactions, ...estimatesFor(data).rows].sort((a, b) => a.txn_date.localeCompare(b.txn_date));

function useInvestmentData() {
  const { user } = useAuth();

  return useQuery({
    queryKey: [KEY, user?.id],
    queryFn: async (): Promise<InvestmentData> => {
      if (!user) {
        return {
          assets: [],
          transactions: [],
          observations: [],
          prices: [],
          recentPrices: [],
          fxRates: [],
          imports: [],
          smsBalances: [],
          accountAliases: [],
          depositoryHoldings: [],
          depositoryMovements: [],
        };
      }
      const [
        assets,
        transactions,
        observations,
        prices,
        recentPrices,
        fxRates,
        imports,
        smsBalances,
        accountAliases,
        depositoryHoldings,
        depositoryMovements,
      ] = await Promise.all([
        fetchAll<AssetRow>(() =>
          db
            .from('assets')
            .select('id, asset_class, name, identity_key, isin, amfi_code, ticker, exchange, currency, terms')
            .eq('user_id', user.id)
            .order('id', { ascending: true }),
        ),
        fetchAll<AssetTransactionRow>(() =>
          db
            .from('asset_transactions')
            .select(
              'id, asset_id, account_ref, txn_date, txn_type, raw_type, description, units, price, amount, currency, fx_rate, fx_rate_date, amount_inr, source_kind, created_at',
            )
            .eq('user_id', user.id)
            .order('txn_date', { ascending: true })
            // Tiebreaker so pages stay stable when rows share a date.
            .order('id', { ascending: true }),
        ),
        fetchAll<ObservationRow>(() =>
          db
            .from('asset_unit_observations')
            .select('asset_id, account_ref, as_of, units, value, source_kind, created_at')
            .eq('user_id', user.id)
            .order('as_of', { ascending: true })
            .order('id', { ascending: true }),
        ),
        fetchAll<LatestPriceRow>(() =>
          db
            .from('asset_latest_prices')
            .select('asset_id, price_date, price, currency, source')
            .order('asset_id', { ascending: true }),
        ),
        // The previous price for the 1D change; RLS limits it to the owner's assets.
        fetchAll<Omit<LatestPriceRow, 'source'>>(() =>
          db
            .from('asset_prices')
            .select('asset_id, price_date, price, currency')
            .gte('price_date', new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10))
            .order('asset_id', { ascending: true })
            .order('price_date', { ascending: true }),
        ),
        // Only the last few weeks: a price is valued at the rate on or before its date.
        fetchAll<FxRateRow>(() =>
          db
            .from('fx_rates')
            .select('currency, rate_date, inr_per_unit')
            .gte('rate_date', new Date(Date.now() - 45 * 86_400_000).toISOString().slice(0, 10))
            .order('currency', { ascending: true })
            .order('rate_date', { ascending: true }),
        ),
        fetchAll<StatementImportRow>(() =>
          db
            .from('statement_imports')
            .select('id, source_kind, period_start, period_end, rows_added, rows_skipped, created_at')
            .eq('user_id', user.id)
            .order('period_end', { ascending: false })
            .order('created_at', { ascending: false })
            .order('id', { ascending: true }),
        ),
        fetchSmsBalances(user.id),
        fetchAccountAliases(user.id),
        fetchAll<DepositoryHoldingRow>(() =>
          db
            .from('depository_holdings')
            .select('import_id, period_end, account_ref, isin, name, security_type, units')
            .eq('user_id', user.id)
            .order('period_end', { ascending: true })
            .order('id', { ascending: true }),
        ),
        fetchAll<DepositoryMovementRow>(() =>
          db
            .from('depository_movements')
            .select('import_id, account_ref, isin, row_ordinal, txn_date, units, closing_units, kind, nav, nav_date')
            .eq('user_id', user.id)
            .order('txn_date', { ascending: true })
            .order('id', { ascending: true }),
        ),
      ]);
      return {
        assets,
        transactions,
        observations,
        prices,
        recentPrices,
        fxRates,
        imports,
        smsBalances,
        accountAliases,
        depositoryHoldings,
        depositoryMovements,
      };
    },
    enabled: !!user,
  });
}

export function useInvestments() {
  const query = useInvestmentData();

  const view = useMemo((): InvestmentsView | null => {
    const data = query.data;
    if (!data) return null;

    const estimates = estimatesFor(data);
    const ledgerRows = withEstimates(data);
    const ledgerTxns = toLedgerTxns(ledgerRows);
    const smsByAsset = latestSmsBalances(
      data.assets.filter((a) => a.asset_class === 'bank'),
      data.smsBalances,
      data.accountAliases,
    );
    const smsInUse = new Map<string, SmsBalance>();
    for (const [assetId, sms] of smsByAsset) {
      const manual = data.observations
        .filter((o) => o.asset_id === assetId && o.units === null && o.value !== null)
        .reduce<ObservationRow | null>(
          (best, o) =>
            !best || o.as_of > best.as_of || (o.as_of === best.as_of && (o.created_at ?? '') > (best.created_at ?? ''))
              ? o
              : best,
          null,
        );
      if (smsIsNewer(sms, manual)) smsInUse.set(assetId, sms);
    }
    const valuedObservations = [
      ...data.observations.filter((o) => o.as_of !== smsInUse.get(o.asset_id)?.date),
      ...[...smsInUse].map(([assetId, sms]) => smsObservation(assetId, sms)),
    ];

    const priced = (p: Omit<LatestPriceRow, 'source'>) => {
      const rate = p.currency === 'INR' ? null : rateFor(data.fxRates, p.currency, p.price_date);
      return {
        assetId: p.asset_id,
        date: p.price_date,
        price: p.price,
        currency: p.currency,
        inrPerUnit: rate?.inr_per_unit ?? null,
        rateDate: rate?.rate_date ?? null,
      };
    };
    const latestDate = new Map(data.prices.map((p) => [p.asset_id, p.price_date]));
    const previous = new Map<string, Omit<LatestPriceRow, 'source'>>();
    for (const p of data.recentPrices) {
      const latest = latestDate.get(p.asset_id);
      if (latest && p.price_date < latest) previous.set(p.asset_id, p);
    }

    const portfolio = computePortfolio({
      asOf: format(new Date(), 'yyyy-MM-dd'),
      assets: data.assets.map((a) => ({ id: a.id, assetClass: a.asset_class, terms: a.terms })),
      transactions: ledgerTxns,
      awaitingCas: estimates.awaiting,
      prices: data.prices.map(priced),
      previousPrices: [...previous.values()].map(priced),
      observations: valuedObservations.map((o) => ({
        assetId: o.asset_id,
        accountRef: o.account_ref,
        asOf: o.as_of,
        units: o.units,
        value: o.value,
        // INDmoney's holdings report trails its trades by a day or more.
        lagDays: o.source_kind === 'indmoney_holdings' ? 3 : 0,
      })),
    });

    const assetById = new Map(data.assets.map((a) => [a.id, a]));
    const ledgerByAsset = new Map<string, AssetTransactionRow[]>();
    for (let i = ledgerRows.length - 1; i >= 0; i--) {
      const t = ledgerRows[i];
      const list = ledgerByAsset.get(t.asset_id) ?? [];
      list.push(t);
      ledgerByAsset.set(t.asset_id, list);
    }
    for (const list of ledgerByAsset.values()) {
      list.sort(
        (a, b) =>
          b.txn_date.localeCompare(a.txn_date) ||
          Number(a.units === null) - Number(b.units === null),
      );
    }

    const balancesByAsset = new Map<string, ObservationRow[]>();
    for (const o of data.observations) {
      if (o.units !== null || o.value === null) continue;
      const list = balancesByAsset.get(o.asset_id) ?? [];
      list.push(o);
      balancesByAsset.set(o.asset_id, list);
    }
    for (const [assetId, sms] of smsByAsset) {
      balancesByAsset.set(assetId, [...(balancesByAsset.get(assetId) ?? []), smsObservation(assetId, sms)]);
    }
    for (const list of balancesByAsset.values()) {
      list.sort((a, b) => b.as_of.localeCompare(a.as_of) || (b.created_at ?? '').localeCompare(a.created_at ?? ''));
    }

    const holdings: FundHolding[] = [];
    for (const h of portfolio.holdings) {
      const asset = assetById.get(h.assetId);
      if (!asset) continue;
      holdings.push({
        ...h,
        asset,
        ledger: ledgerByAsset.get(h.assetId) ?? [],
        balances: balancesByAsset.get(h.assetId) ?? [],
        smsBalance: smsByAsset.get(h.assetId) ?? null,
        valueFromSms: smsInUse.has(h.assetId),
      });
    }

    const classes: AssetClassView[] = CLASSES.map(({ key, label, sources }) => {
      const members = holdings.filter((h) => h.asset.asset_class === key);
      const priceDates = members
        .filter((h) => h.held && h.priceDate)
        .map((h) => h.priceDate as string)
        .sort();
      const asOf = data.imports
        .filter((i) => sources.includes(i.source_kind))
        .map((i) => i.period_end)
        .sort();
      return {
        key,
        slug: CLASS_SLUG[key],
        label,
        holdings: members,
        value: members.reduce((sum, h) => sum + (h.value ?? 0), 0),
        totals: totalsOf(members),
        holdingsAsOf: asOf[asOf.length - 1] ?? null,
        pricesAsOf: priceDates[priceDates.length - 1] ?? null,
        oldestPriceDate: priceDates[0] ?? null,
      };
    }).filter((c) => c.holdings.length > 0);

    return {
      holdings,
      classes,
      totals: portfolio.totals,
      latestImport: data.imports[0] ?? null,
    };
  }, [query.data]);

  return {
    view,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}

interface HistoryData {
  monthPrices: MonthPrice[];
  fx: FxPoint[];
}

// Keyed on the query results' identities, so each level of the pages reuses one computation.
const historyCache = new WeakMap<InvestmentData, WeakMap<HistoryData, HistoryMonth[]>>();

/** The portfolio at every past month-end, for the growth charts. Loads after the page. */
export function useInvestmentHistory() {
  const { user } = useAuth();
  const base = useInvestmentData();
  const extra = useQuery({
    queryKey: [KEY, 'history', user?.id],
    queryFn: async (): Promise<HistoryData> => {
      const [prices, rates] = await Promise.all([
        fetchAll<{ asset_id: string; month: string; price_date: string; price: number; currency: string }>(() =>
          db
            .from('asset_month_end_prices')
            .select('asset_id, month, price_date, price, currency')
            .order('asset_id', { ascending: true })
            .order('month', { ascending: true }),
        ),
        fetchAll<FxRateRow>(() =>
          db
            .from('fx_rates')
            .select('currency, rate_date, inr_per_unit')
            .order('currency', { ascending: true })
            .order('rate_date', { ascending: true }),
        ),
      ]);
      return {
        monthPrices: prices.map((p) => ({ assetId: p.asset_id, month: p.month, date: p.price_date, price: p.price, currency: p.currency })),
        fx: rates.map((r) => ({ currency: r.currency, date: r.rate_date, inrPerUnit: r.inr_per_unit })),
      };
    },
    enabled: !!user && !!base.data,
  });

  const history = useMemo((): HistoryMonth[] | null => {
    const data = base.data;
    const more = extra.data;
    if (!data || !more) return null;
    const cached = historyCache.get(data)?.get(more);
    if (cached) return cached;
    const today = format(new Date(), 'yyyy-MM-dd');
    const [y, m] = today.split('-').map(Number);
    const lastMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    const computed = portfolioHistory({
      assets: data.assets.map((a) => ({ id: a.id, assetClass: a.asset_class, terms: a.terms })),
      transactions: toLedgerTxns(withEstimates(data)),
      observations: data.observations
        .filter((o) => o.source_kind !== 'sms')
        .map((o) => ({ assetId: o.asset_id, accountRef: o.account_ref, asOf: o.as_of, units: o.units, value: o.value })),
      monthPrices: more.monthPrices,
      fx: more.fx,
      lastMonth,
    });
    const inner = historyCache.get(data) ?? new WeakMap<HistoryData, HistoryMonth[]>();
    inner.set(more, computed);
    historyCache.set(data, inner);
    return computed;
  }, [base.data, extra.data]);

  return { history, fx: extra.data?.fx ?? null, isLoading: base.isLoading || extra.isLoading, isError: extra.isError };
}

/** Daily benchmark closes, loaded only while a vs Benchmark chart is open. */
/** Module-level so React Query keeps the combined result stable between renders. */
function combineBenchmarkPrices(results: { data?: BenchmarkPrice[]; isLoading: boolean; error: Error | null }[]) {
  const isLoading = results.some((r) => r.isLoading);
  const error = results.find((r) => r.error)?.error ?? null;
  return { data: isLoading || error ? undefined : results.flatMap((r) => r.data ?? []), isLoading, error };
}

/** Daily closes for the benchmarks in use, one cached query each, from `from` on. */
export function useBenchmarkPrices(keys: BenchmarkKey[], from: string | null) {
  const { user } = useAuth();
  return useQueries({
    queries: keys.map((key) => ({
      queryKey: [KEY, 'benchmark', key, from],
      queryFn: async (): Promise<BenchmarkPrice[]> => {
        const rows = await fetchAll<{ price_date: string; price: number; currency: string }>(() =>
          db
            .from('benchmark_prices')
            .select('price_date, price, currency')
            .eq('benchmark', key)
            .gte('price_date', from!)
            .order('price_date', { ascending: true }),
        );
        return rows.map((r) => ({ benchmark: key, date: r.price_date, price: Number(r.price), currency: r.currency }));
      },
      enabled: !!user && !!from,
      staleTime: 6 * 60 * 60 * 1000,
    })),
    combine: combineBenchmarkPrices,
  });
}

export interface FundReturnRow {
  amfi_code: string;
  as_of: string;
  scheme_name: string;
  category: string;
  peer_key: string;
  peer_member: boolean;
  direct_code: string | null;
  nav_date: string;
  cagr_1y: number | null;
  cagr_3y: number | null;
  cagr_5y: number | null;
  pct_1y: number | null;
  pct_3y: number | null;
  pct_5y: number | null;
}

export interface FundPeerGroup {
  peer_key: string;
  as_of: string;
  label: string;
  passive: boolean;
  period: '1Y' | '3Y' | '5Y';
  peer_count: number;
  median: number | null;
  q1: number | null;
  q3: number | null;
}

export interface FundPerformance {
  /** The held plan's own row (its CAGRs). */
  own: FundReturnRow;
  /** The row ranked among peers: the held plan, or its direct growth plan. */
  ranked: FundReturnRow | null;
  groups: FundPeerGroup[];
}

const latestBy = <T extends { as_of: string }>(rows: T[], key: (r: T) => string) => {
  const out = new Map<string, T>();
  for (const r of rows) {
    const seen = out.get(key(r));
    if (!seen || r.as_of > seen.as_of) out.set(key(r), r);
  }
  return out;
};

/** Each held fund's returns against its category peers, keyed by AMFI code. */
/** The latest CDSL statement against the funds on record. Null when it shows nothing new. */
export function useCdslCheck() {
  const base = useInvestmentData();
  const { view } = useInvestments();
  const check = useMemo(() => {
    if (!view || !base.data) return null;
    const statements = base.data.imports.filter((i) => i.source_kind === 'cdsl_cas');
    const latest = statements.reduce<StatementImportRow | null>(
      (best, s) =>
        !best || s.period_end > best.period_end || (s.period_end === best.period_end && (s.period_start ?? '') > (best.period_start ?? ''))
          ? s
          : best,
      null,
    );
    if (!latest) return null;
    const rows: CdslHoldingRow[] = base.data.depositoryHoldings
      .filter((h) => h.security_type === 'mutual_fund' && (h.import_id === latest.id || h.period_end < latest.period_end))
      .map((h) => ({ isin: h.isin, name: h.name, period_end: h.period_end, units: Number(h.units) }));
    const casAsOf = new Map<string, string>();
    for (const o of base.data.observations) {
      if (o.source_kind !== 'cas_detailed') continue;
      const seen = casAsOf.get(o.asset_id);
      if (!seen || o.as_of > seen) casAsOf.set(o.asset_id, o.as_of);
    }
    const funds: CdslFund[] = view.holdings
      .filter((h) => h.asset.asset_class === 'mutual_fund' && h.asset.isin && !h.awaitingCas)
      .map((h) => ({ assetId: h.assetId, isin: h.asset.isin!, name: h.asset.name, units: h.units, casAsOf: casAsOf.get(h.assetId) ?? null }));
    const awaitingIsins = new Set(view.holdings.filter((h) => h.awaitingCas).map((h) => h.asset.isin));
    return cdslCheck(
      rows.filter((r) => !awaitingIsins.has(r.isin)),
      funds,
    );
  }, [view, base.data]);
  return { check, isLoading: base.isLoading };
}

export function useFundPerformance() {
  const { user } = useAuth();
  const base = useInvestmentData();
  const codes = useMemo(
    () => [...new Set((base.data?.assets ?? []).filter((a) => a.asset_class === 'mutual_fund' && a.amfi_code).map((a) => a.amfi_code!))].sort(),
    [base.data],
  );
  return useQuery({
    queryKey: [KEY, 'fund-performance', user?.id, codes.join(',')],
    queryFn: async (): Promise<Map<string, FundPerformance>> => {
      const select = 'amfi_code, as_of, scheme_name, category, peer_key, peer_member, direct_code, nav_date, cagr_1y, cagr_3y, cagr_5y, pct_1y, pct_3y, pct_5y';
      const { data: heldRows, error } = await db.from('fund_scheme_returns').select(select).in('amfi_code', codes);
      if (error) throw error;
      const own = latestBy((heldRows ?? []) as FundReturnRow[], (r) => r.amfi_code);
      const siblings = [...new Set([...own.values()].filter((r) => !r.peer_member && r.direct_code).map((r) => r.direct_code!))];
      let siblingRows = new Map<string, FundReturnRow>();
      if (siblings.length > 0) {
        const { data, error: sErr } = await db.from('fund_scheme_returns').select(select).in('amfi_code', siblings);
        if (sErr) throw sErr;
        siblingRows = latestBy((data ?? []) as FundReturnRow[], (r) => r.amfi_code);
      }
      const peerKeys = [...new Set([...own.values()].map((r) => r.peer_key))];
      const { data: groupRows, error: gErr } = peerKeys.length
        ? await db.from('fund_peer_groups').select('peer_key, as_of, label, passive, period, peer_count, median, q1, q3').in('peer_key', peerKeys)
        : { data: [], error: null };
      if (gErr) throw gErr;
      const groups = (groupRows ?? []) as FundPeerGroup[];
      const latestAsOf = latestBy(groups, (g) => g.peer_key);
      const out = new Map<string, FundPerformance>();
      for (const [code, row] of own) {
        const ranked = row.peer_member ? row : row.direct_code ? (siblingRows.get(row.direct_code) ?? null) : null;
        const asOf = latestAsOf.get(row.peer_key)?.as_of;
        out.set(code, { own: row, ranked, groups: groups.filter((g) => g.peer_key === row.peer_key && g.as_of === asOf) });
      }
      return out;
    },
    enabled: !!user && codes.length > 0,
    staleTime: 6 * 60 * 60 * 1000,
  });
}

export interface ImportRefusal {
  code: string;
  message: string;
}

export interface ImportPreviewFund {
  name: string;
  isin: string | null;
  account_ref: string;
  /** Null when the file states no holdings (trade histories). */
  closing_units: string | null;
  derived_units: string;
  reconciled: boolean | null;
  /** More units sold than bought: earlier purchases are missing. */
  short: boolean;
  new_count: number;
  existing_count: number;
  /** Stored rows from a less exact source that this file replaces. */
  upgrade_count: number;
}

export interface ImportPreview {
  success: true;
  statement: { kind: string; period_start: string; period_end: string };
  funds: ImportPreviewFund[];
  new_count: number;
  existing_count: number;
  upgrade_count: number;
  refusals: ImportRefusal[];
  /** Shown but never block the import. */
  notes: ImportRefusal[];
}

export interface ImportCommitResult {
  success: true;
  import_id: string;
  added: number;
  skipped: number;
  /** Rows replaced by this file's more exact figures. */
  upgraded: number;
}

export type ImportErrorCode =
  | 'bad_password'
  | 'unreadable'
  | 'unsupported'
  | 'invalid_request'
  | 'refused'
  | 'fx_unavailable'
  | 'unsupported_layout'
  | 'unsupported_day'
  | 'no_stock_trades'
  | 'checks_failed'
  | 'bse_order_truncated'
  | StatementCode
  | 'unauthorized'
  | 'too_large'
  | 'network'
  | 'unknown';

const IMPORT_ERROR_TEXT: Record<ImportErrorCode, string> = {
  bad_password: 'That password did not open the file. Check it and try again.',
  unreadable: 'This file could not be read as a statement PDF.',
  unsupported:
    'This file is not one that can be imported: a detailed CAMS + KFintech statement, a CDSL statement, a Groww contract note, an EPF passbook, a Groww stock order history or holdings file, an INDmoney trades or holdings report, or a CoinDCX trade report.',
  fx_unavailable: 'The USD/INR rates for these trades could not be fetched. Nothing was imported; try again later.',
  unsupported_layout: "This contract note's layout is not supported yet. Nothing was imported.",
  unsupported_day: 'This kind of trading day is not supported yet. Nothing was imported.',
  no_stock_trades: 'This contract note has no stock trades, so there is nothing to import.',
  checks_failed: 'This contract note does not add up. Nothing was imported.',
  bse_order_truncated:
    'A BSE order number on this contract note is cut short. Import the Groww order history first, then this note. Nothing was imported.',
  not_detailed: 'This is a summary statement. Request the detailed CAS, which lists every transaction.',
  no_period: 'The statement period could not be read. Nothing was imported.',
  not_owner: 'This statement includes folios or accounts that are not registered to your PAN.',
  unexpected_kind: 'This file is not the kind of statement expected. Nothing was imported.',
  units_do_not_add_up: "A security's movements in this statement do not add up. Nothing was imported.",
  units_do_not_chain: "A security's opening balance in this statement does not follow from its previous row. Nothing was imported.",
  holdings_differ: "A security's closing balance differs from the statement's holdings list. Nothing was imported.",
  invalid_request: 'The file did not reach the server intact. Choose it again and retry.',
  refused: 'The statement was read but cannot be imported.',
  unauthorized: 'The server rejected your API key. Check it in Settings.',
  too_large: 'That file is too large to send. Statements up to 3.5 MB are accepted.',
  network: 'Could not reach the server. Nothing was imported.',
  unknown: 'The import failed. Nothing was saved.',
};

export class StatementImportError extends Error {
  code: ImportErrorCode;
  refusals: ImportRefusal[];

  constructor(code: ImportErrorCode, refusals: ImportRefusal[] = [], message?: string) {
    super(message ?? IMPORT_ERROR_TEXT[code]);
    this.name = 'StatementImportError';
    this.code = code;
    this.refusals = refusals;
  }
}

// The backend caps a JSON body at 5 MB and base64 inflates the file by a third.
export const MAX_STATEMENT_BYTES = 3.5 * 1024 * 1024;

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new StatementImportError('unreadable'));
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.readAsDataURL(file);
  });
}

/** The server's wording for these names the failed check; it never quotes the document. */
const STATEMENT_CODES = [
  'not_detailed',
  'no_period',
  'not_owner',
  'unexpected_kind',
  'units_do_not_add_up',
  'units_do_not_chain',
  'holdings_differ',
] as const;
type StatementCode = (typeof STATEMENT_CODES)[number];
const CONTRACT_NOTE_CODES: string[] = [
  'unsupported_layout',
  'unsupported_day',
  'no_stock_trades',
  'checks_failed',
  'bse_order_truncated',
  ...STATEMENT_CODES,
];

const KNOWN_CODES: ReadonlySet<string> = new Set([
  'bad_password',
  'unreadable',
  'unsupported',
  'invalid_request',
  'refused',
  'fx_unavailable',
  ...CONTRACT_NOTE_CODES,
]);

async function postStatement<T>(
  step: 'preview' | 'commit',
  apiKey: string,
  file: File,
  password: string,
): Promise<T> {
  if (!BACKEND_URL) throw new Error('VITE_BACKEND_URL is not configured');
  if (file.size > MAX_STATEMENT_BYTES) throw new StatementImportError('too_large');
  const file_base64 = await fileToBase64(file);

  let res: Response;
  try {
    res = await fetch(`${BACKEND_URL}/api/investments/import/${step}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({ file_base64, password }),
    });
  } catch {
    throw new StatementImportError('network');
  }
  const json = await res.json().catch(() => ({}));
  if (res.ok && json.success) return json as T;

  if (res.status === 401) throw new StatementImportError('unauthorized');
  const refusals: ImportRefusal[] = Array.isArray(json.refusals) ? json.refusals : [];
  const code = KNOWN_CODES.has(json.code) ? (json.code as ImportErrorCode) : 'unknown';
  const serverText = CONTRACT_NOTE_CODES.includes(code) && typeof json.error === 'string' ? json.error : undefined;
  throw new StatementImportError(code, refusals, serverText);
}

interface StatementUpload {
  file: File;
  password: string;
}

// gcTime 0: the mutation's variables hold the password and the file, and must
// not outlive the dialog in the mutation cache. Callers reset() on close.
export function usePreviewStatementImport() {
  const { data: profile } = useProfile();

  return useMutation<ImportPreview, Error, StatementUpload>({
    gcTime: 0,
    mutationFn: async ({ file, password }) => {
      const apiKey = profile?.api_key;
      if (!apiKey) throw new Error('Missing API key. Set one in Settings.');
      return postStatement<ImportPreview>('preview', apiKey, file, password);
    },
  });
}

/** Fetches every price source now; resolves with the sources that failed. */
export function useRefreshPrices() {
  const queryClient = useQueryClient();
  const { data: profile } = useProfile();

  return useMutation<string[], Error, void>({
    mutationFn: async () => {
      const apiKey = profile?.api_key;
      if (!apiKey) throw new Error('Missing API key. Set one in Settings.');
      if (!BACKEND_URL) throw new Error('VITE_BACKEND_URL is not configured');
      const res = await fetch(`${BACKEND_URL}/api/investments/prices/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
        body: '{}',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error ?? 'Could not refresh prices.');
      return Array.isArray(json.failed) ? json.failed : [];
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: [KEY] }),
  });
}

export function useCommitStatementImport() {
  const queryClient = useQueryClient();
  const { data: profile } = useProfile();

  return useMutation<ImportCommitResult, Error, StatementUpload>({
    gcTime: 0,
    mutationFn: async ({ file, password }) => {
      const apiKey = profile?.api_key;
      if (!apiKey) throw new Error('Missing API key. Set one in Settings.');
      return postStatement<ImportCommitResult>('commit', apiKey, file, password);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [KEY] });
    },
  });
}
