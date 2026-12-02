import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { computePortfolio, totalsOf } from '@/lib/investmentMath';
import type { AssetClassView, AssetRow, AssetTransactionRow, FundHolding, InvestmentsView } from '@/hooks/useInvestments';
import InvestmentsLayout from '@/components/investments/InvestmentsLayout';
import { rupee } from '@/components/investments/format';
import { portfolioHistory, type HistoryMonth } from '@/lib/investmentHistory';
import NetWorthPage from '../NetWorthPage';
import InvestmentClassPage from '../InvestmentClassPage';
import InvestmentAssetPage from '../InvestmentAssetPage';

const asset = (id: string, asset_class: string, name: string, terms: Record<string, unknown> | null = null): AssetRow => ({
  id,
  asset_class,
  name,
  identity_key: `test:${id}`,
  isin: null,
  amfi_code: null,
  ticker: null,
  exchange: null,
  currency: 'INR',
  terms,
});

const assets = [asset('fund-a', 'mutual_fund', 'Example Index Fund'), asset('bank-a', 'bank', 'Example Bank', { bank: 'Example', last4: '1234' })];

const buys: AssetTransactionRow[] = Array.from({ length: 30 }, (_, i) => ({
  id: `t${i}`,
  asset_id: 'fund-a',
  account_ref: 'folio',
  txn_date: `2026-${String(1 + (i % 11)).padStart(2, '0')}-${String(1 + Math.floor(i / 11)).padStart(2, '0')}`,
  txn_type: 'buy',
  raw_type: null,
  description: null,
  units: 10,
  price: 100,
  amount: 1000,
  currency: 'INR',
  fx_rate: null,
  fx_rate_date: null,
  amount_inr: 1000,
  source_kind: 'cas_detailed',
  created_at: '2026-12-01T00:00:00Z',
})) as AssetTransactionRow[];

function buildView(): InvestmentsView {
  const portfolio = computePortfolio({
    asOf: '2026-12-01',
    assets: assets.map((a) => ({ id: a.id, assetClass: a.asset_class, terms: a.terms })),
    transactions: buys.map((t) => ({
      id: t.id,
      assetId: t.asset_id,
      accountRef: t.account_ref,
      date: t.txn_date,
      type: t.txn_type,
      units: t.units,
      amount: t.amount,
    })),
    prices: [{ assetId: 'fund-a', date: '2026-11-30', price: 110, currency: 'INR', inrPerUnit: null, rateDate: null }],
    previousPrices: [{ assetId: 'fund-a', date: '2026-11-28', price: 105, currency: 'INR', inrPerUnit: null, rateDate: null }],
    observations: [{ assetId: 'bank-a', accountRef: '', asOf: '2026-11-30', units: null, value: 50000 }],
  });
  const holdings: FundHolding[] = portfolio.holdings.map((h) => ({
    ...h,
    asset: assets.find((a) => a.id === h.assetId)!,
    ledger: h.assetId === 'fund-a' ? [...buys].reverse() : [],
    balances: [],
    smsBalance: null,
    valueFromSms: false,
  }));
  const cls = (key: AssetClassView['key'], slug: string, label: string): AssetClassView => {
    const members = holdings.filter((h) => h.asset.asset_class === key);
    return {
      key,
      slug,
      label,
      holdings: members,
      value: members.reduce((s, h) => s + (h.value ?? 0), 0),
      totals: totalsOf(members),
      holdingsAsOf: '2026-12-01',
      pricesAsOf: '2026-11-30',
      oldestPriceDate: '2026-11-30',
    };
  };
  return {
    holdings,
    classes: [cls('mutual_fund', 'mutual-funds', 'Mutual funds'), cls('bank', 'bank', 'Bank balances')],
    totals: portfolio.totals,
    latestImport: null,
  };
}

const view = buildView();

vi.mock('@/hooks/useInvestments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useInvestments')>()),
  useInvestments: () => ({ view, isLoading: false, isError: false, error: null, refetch: vi.fn() }),
  useRefreshPrices: () => ({ mutate: vi.fn(), isPending: false }),
  useInvestmentHistory: () => historyState.current,
}));
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const historyState = vi.hoisted(() => ({
  current: { history: null as HistoryMonth[] | null, isLoading: true, isError: false },
}));
const dues = vi.hoisted(() => ({ current: { cards: [] as unknown[], total: 0, monthStart: '', isLoading: false } }));
vi.mock('@/hooks/useCardDues', () => ({
  useCardDues: () => dues.current,
  useCardDuesHistory: () => ({ byMonth: new Map(), hasCards: false, isLoading: false }),
}));
vi.mock('@/hooks/useChartPrefs', () => ({
  useChartPrefs: () => ({
    period: 'ALL',
    view: 'investments',
    setPeriod: vi.fn(),
    setView: vi.fn(),
    isDefault: () => true,
    saveDefault: vi.fn(),
    saving: false,
    saveError: null,
  }),
}));
vi.mock('@/components/investments/BrokerMailStatus', () => ({ BrokerMailStatus: () => null }));
vi.mock('@/components/investments/ImportStatementDialog', () => ({ ImportStatementDialog: () => null }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));

function at(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/investments" element={<InvestmentsLayout />}>
            <Route index element={<NetWorthPage />} />
            <Route path=":classSlug" element={<InvestmentClassPage />} />
            <Route path=":classSlug/:assetId" element={<InvestmentAssetPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('net worth page', () => {
  it('leads with net worth, then links each class to its own page and lists bank accounts', () => {
    at('/investments');
    expect(screen.getByRole('heading', { name: 'Net worth' })).toBeInTheDocument();
    expect(view.totals.netWorth).toBe(view.totals.value + 50000);
    expect(screen.getByText(rupee(view.totals.netWorth))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Mutual funds/ })).toHaveAttribute('href', '/investments/mutual-funds');
    expect(screen.getByText('Example Bank')).toBeInTheDocument();
    expect(screen.queryByText(/realised/i)).not.toBeInTheDocument();
  });

  it("shows today's move and links the top gainer to its instrument page", () => {
    at('/investments');
    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(view.totals.dayChange?.amount).toBe(300 * 5);
    expect(screen.getByRole('link', { name: /Example Index Fund/ })).toHaveAttribute('href', '/investments/mutual-funds/fund-a');
    expect(screen.getByText('None since the last prices')).toBeInTheDocument();
  });
});

describe('liabilities', () => {
  it('takes marked cards’ spend this month off net worth and links each card to its transactions', () => {
    const cardAccount = {
      display: 'Example Card ••1111',
      technicalDisplay: 'Example ••1111',
      nickname: '',
      nicknameId: null,
      bankName: 'Example',
      accountLast4: '1111',
      transactionCount: 3,
      rawAccounts: [{ bankName: 'Example', accountLast4: '1111' }],
      savedAccountId: null,
      available: { value: 40000, at: '2026-12-01T10:00:00Z' },
      isCard: true,
    };
    dues.current = { cards: [{ card: cardAccount, charged: 2000, count: 3 }], total: 2000, monthStart: '', isLoading: false };
    try {
      at('/investments');
      expect(screen.getByText(rupee(view.totals.netWorth - 2000))).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Example Card/ })).toHaveAttribute(
        'href',
        '/transactions?bank=Example&account=1111',
      );
      expect(screen.getByText(/available limit/)).toBeInTheDocument();
    } finally {
      dues.current = { cards: [], total: 0, monthStart: '', isLoading: false };
    }
  });

  it('points to the Bank Accounts page when no card is marked', () => {
    at('/investments');
    expect(screen.getByRole('link', { name: 'Bank Accounts' })).toHaveAttribute('href', '/bank-accounts');
  });
});

describe('class page', () => {
  it("lists the class's holdings, each linking to its instrument page", () => {
    at('/investments/mutual-funds');
    expect(screen.getByRole('heading', { name: 'Mutual funds' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Example Index Fund/ })).toHaveAttribute('href', '/investments/mutual-funds/fund-a');
    expect(screen.getByRole('link', { name: /Net worth/ })).toHaveAttribute('href', '/investments');
  });

  it('says so for a class the owner does not hold', () => {
    at('/investments/not-a-class');
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
  });
});

describe('instrument page', () => {
  it('shows the returns strip and pages through transactions 25 at a time', () => {
    at('/investments/mutual-funds/fund-a');
    expect(screen.getByRole('heading', { name: 'Example Index Fund' })).toBeInTheDocument();
    expect(screen.getByText('Invested value')).toBeInTheDocument();
    expect(screen.getByText('1–25 of 30')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Older →'));
    expect(screen.getByText('26–30 of 30')).toBeInTheDocument();
  });

  it('draws its growth once the history has loaded', () => {
    historyState.current = {
      history: portfolioHistory({
        assets: [{ id: 'fund-a', assetClass: 'mutual_fund' }],
        transactions: buys.map((t) => ({ id: t.id, assetId: t.asset_id, accountRef: t.account_ref, date: t.txn_date, type: t.txn_type, units: t.units, amount: t.amount })),
        observations: [],
        monthPrices: [{ assetId: 'fund-a', month: '2026-06', date: '2026-06-30', price: 104, currency: 'INR' }],
        fx: [],
        lastMonth: '2026-11',
      }),
      isLoading: false,
      isError: false,
    };
    try {
      at('/investments/mutual-funds/fund-a');
      expect(screen.getByRole('region', { name: /Current value against invested value/ })).toBeInTheDocument();
      expect(screen.getByText(/drawn at its invested value/)).toBeInTheDocument();
    } finally {
      historyState.current = { history: null, isLoading: true, isError: false };
    }
  });

  it('says so for an asset id that does not exist', () => {
    at('/investments/mutual-funds/missing');
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Mutual funds/ })).toHaveAttribute('href', '/investments/mutual-funds');
  });
});
