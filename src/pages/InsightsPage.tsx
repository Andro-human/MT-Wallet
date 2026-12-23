import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { startOfMonth, endOfMonth, subMonths, format, eachMonthOfInterval, startOfDay, endOfDay } from 'date-fns';
import { ChevronDown, Folder, Calendar, X, Filter, BarChart3, Layers, LayoutGrid, HandCoins } from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { MonthYearPicker } from '@/components/ui/MonthYearPicker';
import { useTransactions } from '@/hooks/useTransactions';
import { useCategories } from '@/hooks/useCategories';
import { useTransactionGroups } from '@/hooks/useTransactionGroups';
import { useBankAccounts } from '@/hooks/useBankAccounts';
import { useFinanceContext } from '@/hooks/useFinanceData';
import { MonthlySummaryCard } from '@/components/insights/MonthlySummaryCard';
import { MonthDifferences } from '@/components/insights/MonthDifferences';
import { useMonthlySummary } from '@/hooks/useMonthlySummary';
import { useCashbackTotal } from '@/hooks/useCashbackTotal';
import {
  netAmount as computeNetAmount,
  creditNet,
  expenseShares,
  filterOutDuplicates,
  netOfCashback,
  spentByCategory,
} from '@/lib/transactionMath';
import { keysSplitSince } from '@/lib/reviewStaleness';
import { formatINR, formatINRCompact } from '@/lib/formatCurrency';
import { LONG_TAIL_COLOR, FOLD_STACK, FOLD_LABEL, assignColors } from '@/lib/categoryColors';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { updateSearchParams } from '@/lib/searchParams';
import { monthsTouched } from '@/lib/monthsTouched';

type TimeRange = '1-month' | '3-months' | '6-months' | 'custom';
type ChartMode = 'total' | 'combined';

// Helper to persist state in URL search params
function useInsightParam(key: string, defaultValue: string) {
  const [searchParams, setSearchParams] = useSearchParams();
  const value = searchParams.get(key) || defaultValue;

  const setValue = useCallback((newValue: string) => {
    updateSearchParams(setSearchParams, (next) => {
      if (newValue === defaultValue) {
        next.delete(key);
      } else {
        next.set(key, newValue);
      }
    });
  }, [key, defaultValue, setSearchParams]);

  return [value, setValue] as const;
}


// ─── Main Component ──────────────────────────────────────────────────────────
export default function InsightsPage() {
  const lastTappedBarRef = useRef<string | null>(null);
  const navigate = useNavigate();
  // Persist key filters in URL so they survive navigation
  const [timeRange, setTimeRange] = useInsightParam('range', '6-months');
  const [chartModeParam, setChartModeParam] = useInsightParam('mode', 'combined');
  const chartMode = chartModeParam as ChartMode;
  const setChartMode = setChartModeParam;
  const [allocTabParam, setAllocTab] = useInsightParam('alloc', 'combined');
  const allocTab = allocTabParam as 'combined' | 'categories' | 'groups';

  // Custom date range stored in URL
  const [searchParams, setSearchParams] = useSearchParams();
  const customStartStr = searchParams.get('from');
  const customEndStr = searchParams.get('to');
  const [customStart, setCustomStartState] = useState<Date>(
    customStartStr ? new Date(customStartStr) : startOfMonth(subMonths(new Date(), 5))
  );
  const [customEnd, setCustomEndState] = useState<Date>(
    customEndStr ? new Date(customEndStr) : new Date()
  );

  const setCustomStart = useCallback((d: Date) => {
    setCustomStartState(d);
    updateSearchParams(setSearchParams, (next) => {
      next.set('from', format(d, 'yyyy-MM-dd'));
    });
  }, [setSearchParams]);

  const setCustomEnd = useCallback((d: Date) => {
    setCustomEndState(d);
    updateSearchParams(setSearchParams, (next) => {
      next.set('to', format(d, 'yyyy-MM-dd'));
    });
  }, [setSearchParams]);

  const [showCustomPicker, setShowCustomPicker] = useState(timeRange === 'custom');
  const [excludedGroups, setExcludedGroups] = useState<Set<string>>(new Set());
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [showBanks, setShowBanks] = useState(false);
  const [showMerchants, setShowMerchants] = useState(false);

  const { data: categories = [] } = useCategories();
  const { data: groups = [] } = useTransactionGroups();
  const { data: bankAccounts = [] } = useBankAccounts();

  const now = new Date();
  const dateRange = useMemo(() => {
    switch (timeRange as TimeRange) {
      case '1-month':
        return { startDate: startOfMonth(now), endDate: endOfMonth(now) };
      case '3-months':
        return { startDate: startOfMonth(subMonths(now, 2)), endDate: endOfMonth(now) };
      case '6-months':
        return { startDate: startOfMonth(subMonths(now, 5)), endDate: endOfMonth(now) };
      case 'custom':
        return {
          startDate: startOfMonth(customStart),
          endDate: endOfMonth(customEnd),
        };
      default:
        return { startDate: startOfMonth(subMonths(now, 5)), endDate: endOfMonth(now) };
    }
  }, [timeRange, customStart, customEnd]);

  const { data: allTransactions = [], isLoading: txnsLoading } = useTransactions(dateRange);

  // The same span immediately before the one on screen, so every row can say
  // whether it is heavier or lighter than usual. A number with nothing to
  // compare it to cannot answer "is that a lot".
  const prevRange = useMemo(() => {
    const start = dateRange.startDate;
    const end = dateRange.endDate;
    const span = end.getTime() - start.getTime();
    return { startDate: new Date(start.getTime() - span - 1), endDate: new Date(start.getTime() - 1) };
  }, [dateRange]);

  const { data: prevTransactions = [] } = useTransactions(prevRange);
  const {
    total: rangeCashback,
    byMonth: cashbackMonths,
    isLoading: cashbackLoading,
  } = useCashbackTotal(dateRange.startDate, dateRange.endDate);

  const { refundTotals, refundAllocations, duplicateExcludeIds, partsByTxn, isReady: contextReady } = useFinanceContext();
  const [expandedAlloc, setExpandedAlloc] = useState<string | null>(null);
  const TOP_TXNS_PAGE = 8;
  const [txnLimit, setTxnLimit] = useState(TOP_TXNS_PAGE);
  const isLoading = txnsLoading || cashbackLoading || !contextReady;

  const netAmount = useCallback(
    (t: { id: string; amount: number | string; is_expense?: boolean | null; is_income?: boolean | null; category_id?: string | null }) =>
      computeNetAmount(t as any, refundTotals),
    [refundTotals],
  );

  // Every category figure on this page goes through here, so a split
  // transaction lands in each of its categories and never in category_id.
  const sharesOf = useCallback(
    (t: Parameters<typeof expenseShares>[0]) => expenseShares(t, refundTotals, partsByTxn),
    [refundTotals, partsByTxn],
  );

  const transactions = useMemo(() => {
    let filtered = allTransactions;

    if (excludedGroups.size > 0) {
      filtered = filtered.filter(t => !t.group_id || !excludedGroups.has(t.group_id));
    }

    filtered = filterOutDuplicates(filtered, duplicateExcludeIds);

    return filtered;
  }, [allTransactions, excludedGroups, duplicateExcludeIds]);

  const hasAdvancedFilters = excludedGroups.size > 0;

  const prevTotals = useMemo(() => {
    const acc: Record<string, number> = {};
    for (const t of filterOutDuplicates(prevTransactions, duplicateExcludeIds)) {
      if (!t.is_expense) continue;
      const value = computeNetAmount(t as any, refundTotals);
      if (value <= 0) continue;
      if (t.group_id) acc[`group_${t.group_id}`] = (acc[`group_${t.group_id}`] || 0) + value;
      // categories tab counts a grouped txn under its category too
      for (const share of sharesOf(t)) {
        const ck = `cat_${share.categoryId}`;
        acc[ck] = (acc[ck] || 0) + share.amount;
      }
    }
    return acc;
  }, [prevTransactions, duplicateExcludeIds, refundTotals, sharesOf]);

  // Muted on purpose: a delta is information, not a verdict (DESIGN.md).
  const deltaFor = useCallback(
    (item: { id: string; amount: number }): string | null => {
      const prev = prevTotals[item.id];
      if (!prev) return item.amount > 0 ? 'new' : null;
      const change = ((item.amount - prev) / prev) * 100;
      if (Math.abs(change) < 1) return 'flat';
      return `${change > 0 ? '+' : '−'}${Math.abs(change).toFixed(0)}%`;
    },
    [prevTotals],
  );

  // ─── Chart Data ────────────────────────────────────────────────────────────

  // Get unique groups that have spending data (for chart legend)
  const activeGroups = useMemo(() => {
    const groupIds = new Set<string>();
    transactions.filter(t => t.is_expense && t.group_id).forEach(t => groupIds.add(t.group_id!));
    return groups.filter(g => groupIds.has(g.id));
  }, [transactions, groups]);

  // Categories with UNGROUPED expense only — grouped txns are represented by their
  // group, never double-counted here. Drives the combined trend's category segments.
  const activeCategories = useMemo(() => {
    const ids = new Set<string>();
    transactions
      .filter(t => t.is_expense && !t.group_id)
      .forEach(t => sharesOf(t).forEach(share => ids.add(share.categoryId)));
    return Array.from(ids).map(id => {
      const c = categories.find(x => x.id === id);
      return {
        id,
        name: c?.name || 'Uncategorized',
        color: c?.color || LONG_TAIL_COLOR,
        icon: c?.icon || '📦',
      };
    });
  }, [transactions, categories, sharesOf]);

  // Unified allocation: each group is one slice; categories cover only UNGROUPED
  // transactions. Groups + ungrouped categories = 100% of spend, no double counting.
  const allocationBreakdown = useMemo(() => {
    const items: {
      id: string;
      linkId: string;
      name: string;
      icon: string;
      color: string;
      amount: number;
      type: 'group' | 'category';
    }[] = [];

    const groupSums: Record<string, number> = {};
    transactions
      .filter(t => t.is_expense && t.group_id)
      .forEach(t => {
        groupSums[t.group_id!] = (groupSums[t.group_id!] || 0) + netAmount(t);
      });
    for (const [groupId, amount] of Object.entries(groupSums)) {
      const group = groups.find(g => g.id === groupId);
      items.push({
        id: `group_${groupId}`,
        linkId: groupId,
        name: group?.name || 'Unknown Group',
        icon: group?.icon || '📁',
        color: group?.color || LONG_TAIL_COLOR,
        amount,
        type: 'group',
      });
    }

    const catSums: Record<string, number> = {};
    transactions
      .filter(t => t.is_expense && !t.group_id)
      .forEach(t => {
        for (const share of sharesOf(t)) {
          catSums[share.categoryId] = (catSums[share.categoryId] || 0) + share.amount;
        }
      });
    for (const [catId, amount] of Object.entries(catSums)) {
      const category = categories.find(c => c.id === catId);
      items.push({
        id: `cat_${catId}`,
        linkId: catId,
        name: category?.name || 'Uncategorized',
        icon: category?.icon || '📦',
        color: category?.color || LONG_TAIL_COLOR,
        amount,
        type: 'category',
      });
    }

    const sorted = items.sort((a, b) => b.amount - a.amount);
    const colors = assignColors(sorted.map(i => i.linkId));
    return sorted.map(item => ({ ...item, color: colors.get(item.linkId)! }));
  }, [transactions, groups, categories, netAmount, sharesOf]);

  // A stacked bar stops being readable past ~10 segments, so the trend keeps the
  // biggest segments across the whole range and folds the rest into one series.
  // Membership is computed over the full range, not per month, so a series never
  // changes colour mid-chart.
  const keptSegKeys = useMemo(
    () =>
      new Set(
        allocationBreakdown
          .slice(0, FOLD_STACK)
          .map(item => (item.type === 'group' ? `group_${item.linkId}` : `cat_${item.linkId}`)),
      ),
    [allocationBreakdown],
  );

  // Monthly trend: bars for spending, line for income (like Axio screenshot)
  const monthlyTrend = useMemo(() => {
    const start = dateRange.startDate || startOfMonth(subMonths(now, 5));
    const end = dateRange.endDate || endOfMonth(now);

    const monthIntervals = eachMonthOfInterval({ start, end });
    const months: Record<string, Record<string, any>> = {};

    monthIntervals.forEach(d => {
      const key = format(d, 'yyyy-MM');
      const label = format(d, "MMM''yy");
      months[key] = { label, rawDate: d, expense: 0, income: 0 };

      // Initialize breakdown columns
      if (chartMode === 'combined') {
        activeGroups.forEach(g => {
          if (keptSegKeys.has(`group_${g.id}`)) months[key][`group_${g.id}`] = 0;
        });
        activeCategories.forEach(c => {
          if (keptSegKeys.has(`cat_${c.id}`)) months[key][`cat_${c.id}`] = 0;
        });
        months[key].seg_other = 0;
      }
    });

    transactions.forEach(t => {
      const key = format(new Date(t.transacted_at), 'yyyy-MM');
      if (!months[key]) return;

      if (t.is_expense) {
        months[key].expense += netAmount(t);

        if (chartMode === 'combined') {
          const segments = t.group_id
            ? [{ segKey: `group_${t.group_id}`, amount: netAmount(t) }]
            : sharesOf(t).map(share => ({ segKey: `cat_${share.categoryId}`, amount: share.amount }));
          for (const { segKey, amount } of segments) {
            const bucket = keptSegKeys.has(segKey) ? segKey : 'seg_other';
            months[key][bucket] = (months[key][bucket] || 0) + amount;
          }
        }
      }
      if (t.is_income) {
        months[key].income += creditNet(t as any, refundAllocations);
      }
    });

    // Segments stay gross: cashback lowers a month's total, never a category.
    for (const [key, month] of Object.entries(months)) {
      const cashback = cashbackMonths.get(key) ?? 0;
      month.cashback = cashback;
      month.expense = netOfCashback(month.expense, cashback);
    }

    return Object.values(months);
  }, [transactions, dateRange, chartMode, activeGroups, activeCategories, keptSegKeys, netAmount, sharesOf, refundAllocations, cashbackMonths]);


  // Pure category breakdown — ALL expense (grouped included). Drilling into a slice
  // here shows every transaction in that category, so the numbers match.
  const categoriesBreakdown = useMemo(() => {
    const sums = spentByCategory(transactions, refundTotals, duplicateExcludeIds, partsByTxn);
    const sorted = Object.entries(sums)
      .map(([catId, amount]) => {
        const c = categories.find(x => x.id === catId);
        return {
          id: `cat_${catId}`,
          linkId: catId,
          name: c?.name || 'Uncategorized',
          icon: c?.icon || '📦',
          color: c?.color || LONG_TAIL_COLOR,
          amount,
          type: 'category' as const,
        };
      })
      .sort((a, b) => b.amount - a.amount);
    const colors = assignColors(sorted.map(i => i.linkId));
    return sorted.map(item => ({ ...item, color: colors.get(item.linkId)! }));
  }, [transactions, categories, refundTotals, duplicateExcludeIds, partsByTxn]);

  // Pure group breakdown.
  const groupsBreakdown = useMemo(() => {
    const sums: Record<string, number> = {};
    transactions
      .filter(t => t.is_expense && t.group_id)
      .forEach(t => {
        sums[t.group_id!] = (sums[t.group_id!] || 0) + netAmount(t);
      });
    const sorted = Object.entries(sums)
      .map(([gid, amount]) => {
        const g = groups.find(x => x.id === gid);
        return {
          id: `group_${gid}`,
          linkId: gid,
          name: g?.name || 'Unknown Group',
          icon: g?.icon || '📁',
          color: g?.color || LONG_TAIL_COLOR,
          amount,
          type: 'group' as const,
        };
      })
      .sort((a, b) => b.amount - a.amount);
    const colors = assignColors(sorted.map(i => i.linkId));
    return sorted.map(item => ({ ...item, color: colors.get(item.linkId)! }));
  }, [transactions, groups, netAmount]);

  // Raw (bank_name, account_last4) -> resolved account (nickname-aware, alias-aware).
  // Built from the alias chain baked into useBankAccounts().
  const rawToResolved = useMemo(() => {
    const m = new Map<
      string,
      { bankName: string; accountLast4: string; display: string }
    >();
    for (const acc of bankAccounts) {
      for (const raw of acc.rawAccounts) {
        m.set(`${raw.bankName}|${raw.accountLast4}`, {
          bankName: acc.bankName,
          accountLast4: acc.accountLast4,
          display: acc.display,
        });
      }
    }
    return m;
  }, [bankAccounts]);

  // Bank account breakdown. Aliased raw accounts roll up to their resolved target.
  const bankBreakdown = useMemo(() => {
    const byKey = new Map<
      string,
      { bankName: string; accountLast4: string; display: string; amount: number }
    >();

    for (const t of transactions) {
      if (!t.is_expense) continue;
      const rawKey = `${t.bank_name ?? ''}|${t.account_last4 ?? ''}`;
      const resolved = rawToResolved.get(rawKey) ?? {
        bankName: t.bank_name ?? '',
        accountLast4: t.account_last4 ?? '',
        display:
          t.bank_name && t.account_last4
            ? `${t.bank_name} ••${t.account_last4}`
            : t.bank_name || (t.account_last4 ? `••${t.account_last4}` : 'Unknown'),
      };
      const resolvedKey = `${resolved.bankName}|${resolved.accountLast4}`;
      const existing = byKey.get(resolvedKey);
      if (existing) {
        existing.amount += netAmount(t);
      } else {
        byKey.set(resolvedKey, { ...resolved, amount: netAmount(t) });
      }
    }

    return Array.from(byKey.values()).sort((a, b) => b.amount - a.amount);
  }, [transactions, rawToResolved, netAmount]);

  const topMerchants = useMemo(() => {
    const groups = new Map<
      string,
      { total: number; casings: Map<string, number> }
    >();

    for (const t of transactions) {
      if (!t.is_expense || !t.merchant) continue;
      const key = t.merchant;
      const g = groups.get(key) ?? { total: 0, casings: new Map<string, number>() };
      g.total += netAmount(t);
      g.casings.set(t.merchant, (g.casings.get(t.merchant) ?? 0) + 1);
      groups.set(key, g);
    }

    return Array.from(groups.values())
      .map(({ total, casings }) => {
        let best = '';
        let bestCount = -1;
        for (const [casing, count] of casings) {
          if (count > bestCount) {
            best = casing;
            bestCount = count;
          }
        }
        return { name: best, amount: total };
      })
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5);
  }, [transactions, netAmount]);

  // Summary stats
  const grossSpent = allocationBreakdown.reduce((sum, c) => sum + c.amount, 0);
  const totalSpent = netOfCashback(grossSpent, rangeCashback);
  const totalIncome = transactions
    .filter(t => t.is_income)
    .reduce((sum, t) => sum + creditNet(t as any, refundAllocations), 0);
  const totalBankSpent = bankBreakdown.reduce((sum, b) => sum + b.amount, 0);
  const bankMax = bankBreakdown.reduce((m, b) => Math.max(m, b.amount), 0);
  const totalGroupSpent = groupsBreakdown.reduce((sum, g) => sum + g.amount, 0);

  // Active Allocation tab: which breakdown + which denominator for its bars.
  const activeAllocation =
    allocTab === 'categories' ? categoriesBreakdown : allocTab === 'groups' ? groupsBreakdown : allocationBreakdown;
  const allocationDenom = allocTab === 'groups' ? totalGroupSpent : grossSpent;
  // Bars scale to the biggest row, not to the total: with ~27 buckets the top
  // one is only ~12% of spend, so a share-of-total bar is a stub at any width.
  // The share still reads as the % on the row.
  const allocationMax = activeAllocation.reduce((m, i) => Math.max(m, i.amount), 0);

  // Months spanned by the current range — each is independently reviewable
  // (never merged). The selector strip and the review card key off these.
  const monthsInRange = useMemo(() => {
    const start = dateRange.startDate || startOfMonth(subMonths(now, 5));
    const end = dateRange.endDate || endOfMonth(now);
    return eachMonthOfInterval({ start, end }).map((d) => ({
      key: format(d, 'yyyy-MM'),
      label: format(d, "MMM ''yy"),
    }));
  }, [dateRange, now]);

  const monthKeysInRange = useMemo(() => monthsInRange.map((m) => m.key), [monthsInRange]);

  const [selectedReviewMonth, setSelectedReviewMonth] = useState<string | null>(null);
  useEffect(() => {
    const keys = monthsInRange.map((m) => m.key);
    setSelectedReviewMonth((prev) =>
      prev && keys.includes(prev) ? prev : (keys[keys.length - 1] ?? null),
    );
  }, [monthsInRange]);

  // Cached AI review for the selected month — feeds the category drill-down's
  // grouped lines (per-month; the strip picks which month).
  const { data: reviewSummary } = useMonthlySummary(selectedReviewMonth);
  const breakdownByKey = useMemo(() => {
    const m = new Map<string, { one_liner: string | null; groups: { label: string; amount: number; count: number }[] }>();
    const stored = reviewSummary?.category_breakdowns ?? [];
    const stale = keysSplitSince(
      transactions.filter(
        (t) => t.is_expense && format(new Date(t.transacted_at), 'yyyy-MM') === selectedReviewMonth,
      ),
      partsByTxn,
      reviewSummary?.generated_at,
      stored,
      (categoryId) => categories.find((c) => c.id === categoryId)?.slug,
    );
    for (const b of stored) {
      if (stale.has(b.category)) continue;
      if (b.reconciled && b.groups.length > 0) m.set(b.category, { one_liner: b.one_liner, groups: b.groups });
    }
    return m;
  }, [reviewSummary, transactions, partsByTxn, categories, selectedReviewMonth]);

  const monthLabelOf = (key: string | null) => (key ? format(new Date(`${key}-01`), "MMM ''yy") : '');

  // The review's own sentence for a bucket. Shown on the row rather than behind
  // the chevron: it is the substance, and a row that explains itself needs no
  // interaction. Only meaningful for a single month, since a breakdown belongs
  // to one review.
  const oneLinerFor = useCallback(
    (item: { type: 'group' | 'category'; linkId: string }): string | null => {
      if (monthsInRange.length > 1) return null;
      const key =
        item.type === 'group'
          ? `group:${item.linkId}`
          : item.linkId === 'uncategorized'
            ? 'uncategorized'
            : categories.find((c) => c.id === item.linkId)?.slug;
      return (key ? breakdownByKey.get(key)?.one_liner : null) ?? null;
    },
    [categories, breakdownByKey, monthsInRange],
  );

  // Biggest transactions of the tile, effective amounts, descending. Scoped to
  // a month when one is given, else the whole selected range. Membership
  // matches the tile's number (combined view excludes grouped txns from
  // category slices).
  const topTxnsFor = useCallback(
    (item: { type: 'group' | 'category'; linkId: string }, monthKey: string | null) =>
      transactions
        .filter(
          (t) =>
            t.is_expense &&
            (!monthKey || format(new Date(t.transacted_at), 'yyyy-MM') === monthKey),
        )
        .flatMap((t) => {
          const whole = t.notes?.trim() || t.merchant || 'Unknown';
          const date = format(new Date(t.transacted_at), 'MMM d');
          if (item.type === 'group') {
            return t.group_id === item.linkId ? [{ id: t.id, label: whole, date, amount: netAmount(t) }] : [];
          }
          if (allocTab === 'combined' && t.group_id) return [];
          const shares = sharesOf(t);
          const share = shares.find((s) => s.categoryId === item.linkId);
          if (!share) return [];
          // A split transaction is listed by the parts that fall here, since
          // its note names every part.
          const label = shares.length > 1 ? share.labels.join(' + ') || whole : whole;
          return [{ id: t.id, label, date, amount: share.amount }];
        })
        .filter((t) => t.amount > 0)
        .sort((a, b) => b.amount - a.amount),
    [transactions, allocTab, netAmount, sharesOf],
  );

  // What to show when a tile is expanded. Single-month range: that month's AI
  // breakdown (categories keyed by slug, groups by `group:<id>`), falling back
  // to the month's biggest transactions. Multi-month range: always the range's
  // biggest transactions — a one-month breakdown under a 6-month total would
  // contradict the tile's number.
  const categoryDetail = useCallback(
    (item: { type: 'group' | 'category'; linkId: string }): {
      lines: { label: string; amount: number; count: number }[];
      txns: { id: string; label: string; date: string; amount: number }[];
      note: string | null;
    } => {
      if (monthsInRange.length > 1) {
        const txns = topTxnsFor(item, null);
        return {
          lines: [],
          txns,
          note: txns.length === 0 ? 'No spend here in this period.' : 'Biggest transactions in this period:',
        };
      }
      const key =
        item.type === 'group'
          ? `group:${item.linkId}`
          : item.linkId === 'uncategorized'
            ? 'uncategorized'
            : categories.find((c) => c.id === item.linkId)?.slug;
      const b = key ? breakdownByKey.get(key) : undefined;
      if (b) {
        return { lines: b.groups, txns: [], note: null };
      }
      const txns = topTxnsFor(item, selectedReviewMonth);
      const note =
        txns.length === 0
          ? 'No spend here this month.'
          : reviewSummary
            ? 'No AI grouping this month — biggest transactions:'
            : `No ${monthLabelOf(selectedReviewMonth)} review yet (written nightly) — biggest transactions:`;
      return { lines: [], txns, note };
    },
    [categories, breakdownByKey, monthsInRange, selectedReviewMonth, reviewSummary, topTxnsFor],
  );

  // Drill-down must match the number shown: the Combined tab's category slices
  // exclude grouped txns, so their links carry &ungrouped=1.
  const allocationLinkFor = (item: { type: 'group' | 'category'; linkId: string }) => {
    if (item.type === 'group') return `/transactions?group=${item.linkId}${dateFilterParams}&sort=amount`;
    const base = item.linkId === 'uncategorized' ? 'uncat=1' : `category=${item.linkId}`;
    const ungrouped = allocTab === 'combined' ? '&ungrouped=1' : '';
    return `/transactions?${base}${ungrouped}${dateFilterParams}&sort=amount`;
  };

  // Per-month averages for the current date range.
  const monthsStat = useMemo(() => {
    const start = dateRange.startDate || startOfMonth(subMonths(now, 5));
    const end = dateRange.endDate || endOfMonth(now);
    return monthsTouched(start, end);
  }, [dateRange, now]);
  const avgSpentPerMonth = monthsStat.count > 0 ? totalSpent / monthsStat.count : 0;
  const avgIncomePerMonth = monthsStat.count > 0 ? totalIncome / monthsStat.count : 0;
  const avgLabel = (value: number) =>
    `~${formatINRCompact(value)}/mo${monthsStat.partial ? ' (partial)' : ''}`;

  const toggleGroup = (groupId: string) => {
    setExcludedGroups(prev => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };


  const clearAdvancedFilters = () => {
    setExcludedGroups(new Set());
  };

  // Build date filter query params to pass to transaction views
  const dateFilterParams = useMemo(() => {
    if (timeRange === 'custom') {
      return `&date=custom&from=${format(customStart, 'yyyy-MM-dd')}&to=${format(customEnd, 'yyyy-MM-dd')}`;
    }
    // Map insight time ranges to activity date filters
    switch (timeRange) {
      case '1-month': return '&date=this-month';
      case '3-months': return '&date=last-3-months';
      case '6-months': return `&date=custom&from=${format(dateRange.startDate, 'yyyy-MM-dd')}&to=${format(dateRange.endDate, 'yyyy-MM-dd')}`;
      default: return '';
    }
  }, [timeRange, customStart, customEnd, dateRange]);


  const CustomTooltip = ({ active, payload }: any) => {
    if (active && payload && payload.length) {
      // Segments sorted by this month's amount (desc); the OUT/IN totals are
      // pinned below a rule so they read as sums, not as another segment.
      const income = payload.find((p: any) => p.dataKey === 'income' && p.value !== 0);
      const rows = payload
        .filter((p: any) => p.dataKey !== 'income' && p.dataKey !== 'expense' && p.value !== 0)
        .sort((a: any, b: any) => b.value - a.value);
      // expense is on the datum whether or not it is drawn as its own bar
      const totalOut = payload[0].payload.expense;
      const cashback = payload[0].payload.cashback;

      return (
        <div className="bg-background border border-border p-3 shadow-2xl">
          <p className="font-mono font-bold text-xs uppercase tracking-wider mb-2 text-muted-foreground">{payload[0].payload.label}</p>
          {rows.map((p: any) => {
            let label = p.dataKey;
            let color = p.stroke || p.fill;

            if (label === 'expense') {
              label = 'OUT';
              color = 'hsl(var(--primary))';
            }
            else if (label === 'income') {
              label = 'IN';
              color = 'hsl(var(--foreground))';
            }
            else if (label.startsWith('group_')) {
              const gId = label.replace('group_', '');
              const g = groups.find(g => g.id === gId);
              label = g?.name || 'Group';
            }
            else if (label.startsWith('cat_')) {
              const cId = label.replace('cat_', '');
              const c = categories.find(c => c.id === cId);
              label = c?.name || 'Uncategorized';
            }
            else if (label === 'seg_other') {
              label = FOLD_LABEL;
              color = LONG_TAIL_COLOR;
            }
            return (
              <div key={p.dataKey} className="flex justify-between gap-4 text-xs font-mono">
                <span style={{ color }}>{label.toUpperCase()}</span>
                <span className="text-foreground">{formatINR(p.value)}</span>
              </div>
            );
          })}
          <div className="mt-2 pt-2 border-t border-border/60 space-y-0.5">
            {cashback ? (
              <div className="flex justify-between gap-4 text-xs font-mono">
                <span className="text-gold">CASHBACK</span>
                <span className="text-gold">−{formatINR(cashback)}</span>
              </div>
            ) : null}
            {totalOut ? (
              <div className="flex justify-between gap-4 text-xs font-mono">
                <span className="text-muted-foreground">OUT</span>
                <span className="text-foreground font-medium">{formatINR(totalOut)}</span>
              </div>
            ) : null}
            {income ? (
              <div className="flex justify-between gap-4 text-xs font-mono">
                <span className="text-gold">IN</span>
                <span className="text-gold font-medium">{formatINR(income.value)}</span>
              </div>
            ) : null}
          </div>
        </div>
      );
    }
    return null;
  };

  const timeRangeOptions = [
    { value: '1-month', label: '1M' },
    { value: '3-months', label: '3M' },
    { value: '6-months', label: '6M' },
    { value: 'custom', label: 'Custom' },
  ];

  return (
    <AppLayout>
      <div className="px-5 pt-safe pb-4 page-shell">
        {/* Header - Neo Style */}
        <motion.div
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="mb-8 border-b border-border/50 pb-4"
        >
          <h1 className="text-3xl font-heading font-bold text-foreground leading-none">Insights</h1>
          <p className="text-xs font-mono text-muted-foreground mt-2 uppercase tracking-widest">
            Spending Analytics
          </p>
        </motion.div>

        {/* Time Range Toggle - Segmented Control */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="rail-scroll mb-6 overflow-x-auto"
        >
          <div className="flex gap-0 border border-border bg-card w-fit">
            {timeRangeOptions.map((range) => (
              <button
                key={range.value}
                onClick={() => {
                  setTimeRange(range.value);
                  if (range.value === 'custom') setShowCustomPicker(true);
                  else setShowCustomPicker(false);
                }}
                className={cn(
                  'px-4 py-2 text-xs font-mono font-bold uppercase tracking-wider transition-all border-r border-border last:border-r-0 hover:bg-muted/10',
                  timeRange === range.value
                    ? 'bg-muted text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {range.label}
              </button>
            ))}
          </div>
        </motion.div>

        {/* Custom Date Range Picker */}
        <AnimatePresence>
          {timeRange === 'custom' && showCustomPicker && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="mb-6 overflow-hidden"
            >
              <div className="neo-card p-4 space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <MonthYearPicker
                    value={customStart}
                    onChange={setCustomStart}
                    label="From"
                    maxDate={customEnd}
                  />
                  <MonthYearPicker
                    value={customEnd}
                    onChange={setCustomEnd}
                    label="To"
                    maxDate={new Date()}
                  />
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-border/50">
                  <p className="text-xs font-mono text-muted-foreground">
                    {format(startOfMonth(customStart), 'MMM yyyy')} – {format(endOfMonth(customEnd), 'MMM yyyy')}
                  </p>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setShowCustomPicker(false)}
                    className="text-xs font-bold uppercase"
                  >
                    Close
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Summary Stats - Neo Style */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.14 }}
          className="grid grid-cols-2 gap-4 mb-6"
        >
          <div className="neo-card p-5 border-l-2 border-l-primary">
            <p className="text-2xs font-mono text-muted-foreground uppercase tracking-wider mb-1">Total Spent</p>
            <p className="text-2xl font-bold text-foreground currency-display">
              {isLoading ? '...' : formatINRCompact(totalSpent)}
            </p>
            {!isLoading && totalSpent > 0 && (
              <p className="text-2xs font-mono text-muted-foreground mt-1">
                {avgLabel(avgSpentPerMonth)}
              </p>
            )}
            {!isLoading && rangeCashback > 0 && (
              <p className="text-2xs font-mono text-muted-foreground mt-0.5">
                after <span className="text-gold">{formatINRCompact(rangeCashback)}</span> cashback
              </p>
            )}
          </div>
          <div className="neo-card p-5 border-l-2 border-l-foreground">
            <p className="text-2xs font-mono text-muted-foreground uppercase tracking-wider mb-1">Total Income</p>
            <p className="text-2xl font-bold text-foreground currency-display">
              {isLoading ? '...' : formatINRCompact(totalIncome)}
            </p>
            {!isLoading && totalIncome > 0 && (
              <p className="text-2xs font-mono text-muted-foreground mt-1">
                {avgLabel(avgIncomePerMonth)}
              </p>
            )}
          </div>
        </motion.div>

        {/* Monthly Trend Chart - Neo Style */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15 }}
          className="neo-card p-6 mb-8"
        >
          <div className="flex items-center justify-between mb-6">
            <div>
              <h3 className="font-heading font-bold text-foreground">Trends</h3>
              <p className="text-xs font-mono text-muted-foreground mt-1 lowercase">
                {chartMode === 'total' ? 'spending vs income' : 'groups + categories'}
              </p>
            </div>

            {/* Chart mode toggle */}
            {(
              <div className="flex gap-2">
                <button
                  onClick={() => setChartMode('total')}
                  className={cn(
                    'p-2 rounded-none border transition-all',
                    chartMode === 'total'
                      ? 'bg-muted border-border text-foreground'
                      : 'border-border text-muted-foreground hover:text-foreground'
                  )}
                >
                  <BarChart3 className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setChartMode('combined')}
                  className={cn(
                    'p-2 rounded-none border transition-all',
                    chartMode === 'combined'
                      ? 'bg-muted border-border text-foreground'
                      : 'border-border text-muted-foreground hover:text-foreground'
                  )}
                >
                  <LayoutGrid className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {isLoading ? (
            <Skeleton className="h-64 w-full bg-muted/20" />
          ) : monthlyTrend.length > 0 ? (
            <>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={monthlyTrend} barCategoryGap="20%" onClick={(state: any) => {
                    if (!state?.activePayload?.[0]?.payload?.rawDate) return;

                    const label = state.activePayload[0].payload.label;
                    const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;

                    // On mobile: first tap shows tooltip, second tap on same bar filters
                    if (isTouchDevice && lastTappedBarRef.current !== label) {
                      lastTappedBarRef.current = label;
                      return; // Just show the tooltip, don't navigate
                    }

                    lastTappedBarRef.current = null;
                    const rawDate = state.activePayload[0].payload.rawDate;
                    const start = startOfMonth(rawDate);
                    const end = endOfMonth(rawDate);
                      
                    setCustomStartState(start);
                    setCustomEndState(end);
                    setShowCustomPicker(false);
                      
                    updateSearchParams(setSearchParams, (next) => {
                      next.set('range', 'custom');
                      next.set('from', format(start, 'yyyy-MM-dd'));
                      next.set('to', format(end, 'yyyy-MM-dd'));
                    });
                  }} className="cursor-pointer">
                    <defs>
                      {/* Neo Gradient: Transparent to Lime */}
                      <linearGradient id="expenseBarGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.8} />
                        <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0.1} />
                      </linearGradient>
                    </defs>
                    <XAxis
                      dataKey="label"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10, fontFamily: 'monospace' }}
                      dy={10}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10, fontFamily: 'monospace' }}
                      tickFormatter={(val: number) => formatINRCompact(val).replace('₹', '')}
                      width={45}
                    />
                    <Tooltip content={<CustomTooltip />} cursor={{ fill: 'hsl(var(--foreground))', opacity: 0.05 }} />

                    {/* Bars: spending */}
                    {chartMode === 'total' ? (
                      <Bar
                        dataKey="expense"
                        radius={[2, 2, 0, 0]}
                        fill="url(#expenseBarGrad)"
                        maxBarSize={50}
                      />
                    ) : (
                      <>
                        {(() => {
                          // Stack order + colour follow the Allocation list (spend desc),
                          // which already applies the eight-colour cap per view.
                          const folded = allocationBreakdown.length > FOLD_STACK;
                          return allocationBreakdown.slice(0, FOLD_STACK).map(item => (
                            <Bar
                              key={item.id}
                              dataKey={item.type === 'group' ? `group_${item.linkId}` : `cat_${item.linkId}`}
                              stackId="combined"
                              fill={item.color}
                              maxBarSize={50}
                              radius={[0, 0, 0, 0]}
                            />
                          )).concat(
                            folded
                              ? [
                                  <Bar
                                    key="seg_other"
                                    dataKey="seg_other"
                                    name={FOLD_LABEL}
                                    stackId="combined"
                                    fill={LONG_TAIL_COLOR}
                                    maxBarSize={50}
                                    radius={[0, 0, 0, 0]}
                                  />,
                                ]
                              : [],
                          );
                        })()}
                      </>
                    )}

                    {/* Line: income - White Sharp Line */}
                    <Line
                      type="linear"
                      dataKey="income"
                      stroke="hsl(var(--foreground))"
                      strokeWidth={2}
                      dot={{ r: 3, fill: 'hsl(var(--background))', strokeWidth: 2, stroke: 'hsl(var(--foreground))' }}
                      activeDot={{ r: 5, fill: 'hsl(var(--foreground))' }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </>
          ) : (
            <div className="h-64 flex items-center justify-center border border-dashed border-border text-muted-foreground font-mono text-xs">
              NO TREND DATA AVAILABLE
            </div>
          )}
        </motion.div>

        {/* Monthly AI review — any range. In a multi-month range a selector picks
            which single month's review shows (never merged, tap not hover). */}
        {!isLoading && selectedReviewMonth && (
          <div>
            {monthsInRange.length > 1 && (
              <div className="rail-scroll rail-fade flex gap-2 overflow-x-auto pb-3 -mx-1 px-1">
                {monthsInRange.map((m) => (
                  <button
                    key={m.key}
                    onClick={() => setSelectedReviewMonth(m.key)}
                    className={cn(
                      'px-3 py-1.5 rounded-none border text-[10px] font-mono uppercase tracking-wider whitespace-nowrap transition-all',
                      selectedReviewMonth === m.key
                        ? 'bg-muted border-border text-foreground'
                        : 'border-border text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            )}
            <MonthlySummaryCard month={selectedReviewMonth} />
          </div>
        )}

        {/* Follows the range picker. Rarity is still measured against every stored
            month — only the rows shown are narrowed. */}
        {!isLoading && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.18 }}
            className="neo-card p-6 mb-6"
          >
            <MonthDifferences only={monthKeysInRange} title="What made each month different" />
          </motion.div>
        )}

        {/* Allocation — groups + ungrouped categories, de-duped */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="neo-card p-6 mb-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between mb-4 gap-2 sm:gap-3">
            <h3 className="font-heading font-bold text-foreground">Allocation</h3>
            {groups.length > 0 && (
              <div className="flex gap-1 w-full sm:w-auto">
                {(['combined', 'categories', 'groups'] as const).map(tab => (
                  <button
                    key={tab}
                    onClick={() => setAllocTab(tab)}
                    className={cn(
                      'flex-1 sm:flex-none text-center px-2.5 py-1 rounded-none border text-[10px] font-mono uppercase tracking-wider transition-all',
                      allocTab === tab
                        ? 'bg-muted border-border text-foreground'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            )}
          </div>

          {isLoading ? (
            <div className="space-y-4">
              <Skeleton className="h-10 w-full bg-muted/20" />
            </div>
          ) : activeAllocation.length > 0 ? (
            <div className="space-y-9">
              {activeAllocation.map((item) => {
                const percentage = allocationDenom > 0 ? (item.amount / allocationDenom) * 100 : 0;
                const barWidth = allocationMax > 0 ? (item.amount / allocationMax) * 100 : 0;
                const isExpanded = expandedAlloc === item.id;
                const detail = isExpanded ? categoryDetail(item) : null;
                return (
                  <div key={item.id}>
                    <Link to={allocationLinkFor(item)}>
                      <div className="group cursor-pointer">
                        <div className="flex items-baseline justify-between gap-4 mb-1.5">
                          <span className="flex items-baseline gap-2.5 min-w-0">
                            <span className="text-base leading-none shrink-0">{item.icon}</span>
                            <span className="font-heading text-lg font-normal text-foreground group-hover:text-primary transition-colors truncate">
                              {item.name}
                            </span>
                            {allocTab === 'combined' && item.type === 'group' && (
                              <Layers className="w-3 h-3 text-muted-foreground shrink-0" />
                            )}
                          </span>
                          <span className="flex items-baseline gap-2 shrink-0">
                            {(() => {
                              const d = deltaFor(item);
                              return d ? (
                                <span className="text-2xs amount text-muted-foreground">{d}</span>
                              ) : null;
                            })()}
                            <span className="text-2xs amount text-muted-foreground">
                              {percentage.toFixed(0)}%
                            </span>
                            <span className="amount text-sm text-foreground">
                              {formatINRCompact(item.amount)}
                            </span>
                            <button
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setExpandedAlloc(isExpanded ? null : item.id);
                                setTxnLimit(TOP_TXNS_PAGE);
                              }}
                              aria-label={isExpanded ? 'Hide sub-themes' : 'Show sub-themes'}
                              className="p-1 -m-1 rounded hover:bg-muted/30 transition-colors"
                            >
                              <ChevronDown
                                className={cn(
                                  'w-3.5 h-3.5 text-muted-foreground transition-transform',
                                  isExpanded && 'rotate-180',
                                )}
                              />
                            </button>
                          </span>
                        </div>

                        {(() => {
                          const line = oneLinerFor(item);
                          return line ? (
                            <p className="text-xs leading-relaxed text-muted-foreground mb-2 pr-8 prose-column">{line}</p>
                          ) : null;
                        })()}
                        <div className="h-1.5 bg-muted/20 w-full overflow-hidden rounded-full mb-2">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${barWidth}%` }}
                            transition={{ delay: 0.2, duration: 0.5 }}
                            className="h-full rounded-full"
                            style={{ backgroundColor: item.color }}
                          />
                        </div>
                      </div>
                    </Link>
                    <AnimatePresence>
                      {isExpanded && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.2 }}
                          className="overflow-hidden"
                        >
                          <div className="pt-1 pb-2 pl-10 pr-1 space-y-1.5">
                            {(detail?.lines ?? []).map((s) => (
                              <div key={s.label} className="flex items-center justify-between text-xs">
                                <span className="text-muted-foreground">
                                  {s.label}
                                  <span className="opacity-50 ml-1.5">×{s.count}</span>
                                </span>
                                <span className="font-mono text-muted-foreground">{formatINRCompact(s.amount)}</span>
                              </div>
                            ))}
                            {detail?.note && (
                              <div className="text-xs text-muted-foreground">{detail.note}</div>
                            )}
                            {(detail?.txns ?? []).slice(0, txnLimit).map((t) => (
                              <div key={t.id} className="flex items-center justify-between gap-3 text-xs">
                                <span className="text-muted-foreground truncate">
                                  {t.label}
                                  <span className="opacity-50 ml-1.5">{t.date}</span>
                                </span>
                                <span className="font-mono text-muted-foreground shrink-0">
                                  {formatINRCompact(t.amount)}
                                </span>
                              </div>
                            ))}
                            {(detail?.txns.length ?? 0) > txnLimit && (
                              <button
                                onClick={() => setTxnLimit((l) => l + TOP_TXNS_PAGE)}
                                className="text-[10px] font-mono uppercase tracking-wider text-primary/70 hover:text-primary transition-colors"
                              >
                                Show {Math.min(TOP_TXNS_PAGE, detail!.txns.length - txnLimit)} more
                                <span className="opacity-50 ml-1.5">of {detail!.txns.length}</span>
                              </button>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-center text-muted-foreground py-4 font-mono text-xs">NO DATA</p>
          )}
        </motion.div>

        {/* Bank Account Breakdown */}
        {!isLoading && bankBreakdown.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.23 }}
            className="neo-card p-6 mb-6"
          >
            <button
              onClick={() => setShowBanks(v => !v)}
              className="flex w-full items-center justify-between gap-3 text-left"
              aria-expanded={showBanks}
            >
              <h3 className="font-heading font-bold text-foreground">By Bank Account</h3>
              <span className="flex items-center gap-2 text-xs font-mono text-muted-foreground uppercase tracking-wider">
                {formatINRCompact(totalBankSpent)}
                <ChevronDown className={cn('h-4 w-4 transition-transform', showBanks && 'rotate-180')} />
              </span>
            </button>

            <div className={cn('space-y-9 mt-4', !showBanks && 'hidden')}>
              {bankBreakdown.map((b) => {
                const percentage = bankMax > 0 ? (b.amount / bankMax) * 100 : 0;
                const params = new URLSearchParams();
                if (b.bankName) params.set('bank', b.bankName);
                if (b.accountLast4) params.set('account', b.accountLast4);
                const dateSuffix = dateFilterParams.startsWith('&')
                  ? dateFilterParams.slice(1)
                  : dateFilterParams;
                const qs = [params.toString(), dateSuffix].filter(Boolean).join('&');
                return (
                  <Link
                    key={`${b.bankName}|${b.accountLast4}`}
                    to={`/transactions${qs ? `?${qs}` : ''}`}
                  >
                    <div className="group cursor-pointer">
                      <div className="flex items-center justify-between text-sm mb-2.5">
                        <span className="font-bold text-foreground group-hover:text-primary transition-colors uppercase tracking-wide truncate max-w-[60%]">
                          {b.display || 'Unknown'}
                        </span>
                        <span className="font-mono text-foreground font-medium">
                          {formatINRCompact(b.amount)}
                        </span>
                      </div>
                      <div className="h-1.5 bg-muted/20 w-full overflow-hidden rounded-full mb-2">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${percentage}%` }}
                          transition={{ delay: 0.2, duration: 0.5 }}
                          className="h-full bg-foreground group-hover:bg-primary transition-colors rounded-full"
                        />
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </motion.div>
        )}

        {/* Top Merchants */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.25 }}
          className="neo-card p-6"
        >
          <button
            onClick={() => setShowMerchants(v => !v)}
            className="flex w-full items-center justify-between gap-3 text-left"
            aria-expanded={showMerchants}
          >
            <h3 className="font-heading font-bold text-foreground">Top Merchants</h3>
            <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', showMerchants && 'rotate-180')} />
          </button>

          <div className={cn('mt-4', !showMerchants && 'hidden')}>
          {isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
            </div>
          ) : topMerchants.length > 0 ? (
            <div className="space-y-2">
              {topMerchants.map((merchant, i) => (
                <Link
                  key={merchant.name}
                  to={`/transactions?merchant=${encodeURIComponent(merchant.name)}${dateFilterParams}`}
                >
                  <div className="flex items-center justify-between p-3 border border-transparent hover:border-primary/30 hover:bg-primary/5 transition-all group cursor-pointer">
                    <div className="flex items-center gap-4">
                      <span className="font-mono text-xs text-muted-foreground group-hover:text-primary">
                        0{i + 1}
                      </span>
                      <span className="text-sm font-bold text-foreground uppercase tracking-wide">
                        {merchant.name}
                      </span>
                    </div>
                    <span className="font-mono text-xs text-foreground group-hover:text-primary">
                      {formatINR(merchant.amount)}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <p className="text-center text-muted-foreground py-4 font-mono text-xs">NO DATA</p>
          )}
          </div>
        </motion.div>
      </div>
    </AppLayout>
  );
}
