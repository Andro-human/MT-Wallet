import {
  classifyTransaction,
  expenseShares,
  netAmount,
  type DuplicateExcludeSet,
  type RefundAllocationsMap,
  type RefundTotalsMap,
} from './transactionMath';
import { UNCATEGORIZED, type PartsByTxn } from './splitMath';
import type { TransactionWithCategory } from '@/types/database';

export interface EntityTotal {
  /** Transactions that count, per classifyTransaction. Not the raw row count. */
  counted: number;
  /** Net debit spend after refunds. Credits are excluded, so an income-bearing
   *  category reports its outgoings only. */
  spent: number;
}

export interface EntityTotals {
  byCategory: Record<string, EntityTotal>;
  byGroup: Record<string, EntityTotal>;
  /** Keyed by `${bank_name}|${account_last4}` on the RAW transaction rows, so a
   *  caller holding BankAccountInfo.rawAccounts can fold aliases itself. */
  byRawAccount: Record<string, EntityTotal>;
  maxCategorySpent: number;
  maxGroupSpent: number;
  isLoading: boolean;
}

const EMPTY: EntityTotal = { counted: 0, spent: 0 };

function bump(acc: Record<string, EntityTotal>, key: string, spent: number) {
  const cur = acc[key] ?? { ...EMPTY };
  cur.counted += 1;
  cur.spent += spent;
  acc[key] = cur;
}

export function computeEntityTotals(
  txns: TransactionWithCategory[],
  ctx: {
    refundTotals: RefundTotalsMap;
    refundAllocations: RefundAllocationsMap;
    duplicateExcludeIds: DuplicateExcludeSet;
    partsByTxn: PartsByTxn;
  },
): Omit<EntityTotals, 'isLoading'> {
  const { refundTotals, refundAllocations, duplicateExcludeIds, partsByTxn } = ctx;
  const byCategory: Record<string, EntityTotal> = {};
  const byGroup: Record<string, EntityTotal> = {};
  const byRawAccount: Record<string, EntityTotal> = {};

  for (const t of txns) {
    const bucket = classifyTransaction(t as never, {
      duplicateExcludeIds,
      refundTotals,
      refundAllocations,
    });
    if (bucket !== 'real') continue;

    const isDebit = (t as { direction?: string | null }).direction !== 'credit';
    const spent = isDebit ? netAmount(t as never, refundTotals) : 0;

    if (isDebit) {
      // One count per category a split transaction touches, with its share.
      for (const share of expenseShares(t as never, refundTotals, partsByTxn)) {
        if (share.categoryId !== UNCATEGORIZED) bump(byCategory, share.categoryId, share.amount);
      }
    } else if (t.category_id) {
      bump(byCategory, t.category_id, 0);
    }
    if (t.group_id) bump(byGroup, t.group_id, spent);

    const row = t as { bank_name?: string | null; account_last4?: string | null };
    bump(byRawAccount, `${row.bank_name ?? ''}|${row.account_last4 ?? ''}`, spent);
  }

  const max = (r: Record<string, EntityTotal>) =>
    Object.values(r).reduce((m, e) => Math.max(m, e.spent), 0);

  return {
    byCategory,
    byGroup,
    byRawAccount,
    maxCategorySpent: max(byCategory),
    maxGroupSpent: max(byGroup),
  };
}
