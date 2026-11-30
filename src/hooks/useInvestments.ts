import { useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';
import { useProfile } from './useProfile';
import {
  computePortfolio,
  type AssetTxnType,
  type Holding,
  type LedgerTxn,
  type PortfolioTotals,
} from '@/lib/investmentMath';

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
  currency: string;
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
  source_kind: string;
  created_at: string;
}

interface ObservationRow {
  asset_id: string;
  account_ref: string;
  as_of: string;
  units: number | null;
  value: number | null;
  source_kind: string;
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

interface InvestmentData {
  assets: AssetRow[];
  transactions: AssetTransactionRow[];
  observations: ObservationRow[];
  prices: LatestPriceRow[];
  latestImport: StatementImportRow | null;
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

export interface FundHolding extends Holding {
  asset: AssetRow;
  /** Newest first. */
  ledger: AssetTransactionRow[];
}

export interface InvestmentsView {
  holdings: FundHolding[];
  totals: PortfolioTotals;
  /** period_end of the most recent statement import. */
  holdingsAsOf: string | null;
  /** Newest and oldest price date among funds still held. */
  pricesAsOf: string | null;
  oldestPriceDate: string | null;
  latestImport: StatementImportRow | null;
}

export function useInvestments() {
  const { user } = useAuth();

  const query = useQuery({
    queryKey: [KEY, user?.id],
    queryFn: async (): Promise<InvestmentData> => {
      if (!user) {
        return { assets: [], transactions: [], observations: [], prices: [], latestImport: null };
      }
      const [assets, transactions, observations, prices, imports] = await Promise.all([
        fetchAll<AssetRow>(() =>
          db
            .from('assets')
            .select('id, asset_class, name, identity_key, isin, amfi_code, currency')
            .eq('user_id', user.id)
            .order('id', { ascending: true }),
        ),
        fetchAll<AssetTransactionRow>(() =>
          db
            .from('asset_transactions')
            .select(
              'id, asset_id, account_ref, txn_date, txn_type, raw_type, description, units, price, amount, currency, source_kind, created_at',
            )
            .eq('user_id', user.id)
            .order('txn_date', { ascending: true })
            // Tiebreaker so pages stay stable when rows share a date.
            .order('id', { ascending: true }),
        ),
        fetchAll<ObservationRow>(() =>
          db
            .from('asset_unit_observations')
            .select('asset_id, account_ref, as_of, units, value, source_kind')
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
        db
          .from('statement_imports')
          .select('id, source_kind, period_start, period_end, rows_added, rows_skipped, created_at')
          .eq('user_id', user.id)
          .order('period_end', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(1),
      ]);
      if (imports.error) throw imports.error;
      return {
        assets,
        transactions,
        observations,
        prices,
        latestImport: (imports.data?.[0] as StatementImportRow | undefined) ?? null,
      };
    },
    enabled: !!user,
  });

  const view = useMemo((): InvestmentsView | null => {
    const data = query.data;
    if (!data) return null;

    const ledgerTxns: LedgerTxn[] = data.transactions.map((t) => ({
      id: t.id,
      assetId: t.asset_id,
      accountRef: t.account_ref,
      date: t.txn_date,
      type: t.txn_type,
      rawType: t.raw_type,
      units: t.units,
      price: t.price,
      amount: t.amount,
    }));
    const portfolio = computePortfolio({
      transactions: ledgerTxns,
      prices: data.prices.map((p) => ({ assetId: p.asset_id, date: p.price_date, price: p.price })),
      observations: data.observations.map((o) => ({
        assetId: o.asset_id,
        accountRef: o.account_ref,
        asOf: o.as_of,
        units: o.units,
      })),
    });

    const assetById = new Map(data.assets.map((a) => [a.id, a]));
    const ledgerByAsset = new Map<string, AssetTransactionRow[]>();
    for (let i = data.transactions.length - 1; i >= 0; i--) {
      const t = data.transactions[i];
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

    const holdings: FundHolding[] = [];
    for (const h of portfolio.holdings) {
      const asset = assetById.get(h.assetId);
      if (!asset) continue;
      holdings.push({ ...h, asset, ledger: ledgerByAsset.get(h.assetId) ?? [] });
    }

    const heldPriceDates = holdings
      .filter((h) => h.units > 0 && h.priceDate)
      .map((h) => h.priceDate as string)
      .sort();

    return {
      holdings,
      totals: portfolio.totals,
      holdingsAsOf: data.latestImport?.period_end ?? null,
      pricesAsOf: heldPriceDates[heldPriceDates.length - 1] ?? null,
      oldestPriceDate: heldPriceDates[0] ?? null,
      latestImport: data.latestImport,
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

export interface ImportRefusal {
  code: string;
  message: string;
}

export interface ImportPreviewFund {
  name: string;
  isin: string | null;
  account_ref: string;
  closing_units: string;
  derived_units: string;
  reconciled: boolean;
  new_count: number;
  existing_count: number;
}

export interface ImportPreview {
  success: true;
  statement: { kind: string; period_start: string; period_end: string };
  funds: ImportPreviewFund[];
  new_count: number;
  existing_count: number;
  refusals: ImportRefusal[];
}

export interface ImportCommitResult {
  success: true;
  import_id: string;
  added: number;
  skipped: number;
}

export type ImportErrorCode =
  | 'bad_password'
  | 'unreadable'
  | 'unsupported'
  | 'invalid_request'
  | 'refused'
  | 'unauthorized'
  | 'too_large'
  | 'network'
  | 'unknown';

const IMPORT_ERROR_TEXT: Record<ImportErrorCode, string> = {
  bad_password: 'That password did not open the file. Check it and try again.',
  unreadable: 'This file could not be read as a statement PDF.',
  unsupported:
    'This is not a detailed CAMS + KFintech statement. Summary statements and other types cannot be imported yet.',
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

  constructor(code: ImportErrorCode, refusals: ImportRefusal[] = []) {
    super(IMPORT_ERROR_TEXT[code]);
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

const KNOWN_CODES: ReadonlySet<string> = new Set([
  'bad_password',
  'unreadable',
  'unsupported',
  'invalid_request',
  'refused',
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
  throw new StatementImportError(code, refusals);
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
