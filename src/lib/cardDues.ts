import { classifyTransaction, netAmount, type DuplicateExcludeSet, type RefundAllocationsMap, type RefundTotalsMap } from './transactionMath';

export interface CardAccount {
  display: string;
  bankName: string;
  accountLast4: string;
  rawAccounts: { bankName: string; accountLast4: string }[];
  available?: { value: number; at: string } | null;
}

export interface CardTxn {
  id: string;
  amount: number;
  is_expense: boolean;
  is_income: boolean;
  category_id: string | null;
  cashback_month: string | null;
  direction: string | null;
  bank_name: string | null;
  account_last4: string | null;
  transacted_at?: string;
}

export interface CardDue<A extends CardAccount = CardAccount> {
  card: A;
  /** Counted spend this month, net of refunds. */
  spent: number;
  count: number;
}

/** The first instant of the current calendar month in IST, as an ISO timestamp. */
export function istMonthStart(now = new Date()): string {
  const ym = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(now);
  return `${ym}-01T00:00:00+05:30`;
}

/** Each card's counted spend over `txns`, using the app's counting rule on debits. */
export function cardDues<A extends CardAccount>(
  cards: A[],
  txns: CardTxn[],
  ctx: { duplicateExcludeIds: DuplicateExcludeSet; refundTotals: RefundTotalsMap; refundAllocations: RefundAllocationsMap },
): { cards: CardDue<A>[]; total: number } {
  const byRaw = new Map<string, CardDue<A>>();
  const dues = cards.map((card) => {
    const due: CardDue<A> = { card, spent: 0, count: 0 };
    for (const r of card.rawAccounts) byRaw.set(`${r.bankName}|${r.accountLast4}`, due);
    return due;
  });
  for (const t of txns) {
    if (t.direction === 'credit') continue;
    const due = byRaw.get(`${t.bank_name ?? ''}|${t.account_last4 ?? ''}`);
    if (!due) continue;
    if (classifyTransaction(t, ctx) !== 'real') continue;
    due.spent += netAmount(t, ctx.refundTotals);
    due.count += 1;
  }
  dues.sort((a, b) => b.spent - a.spent);
  return { cards: dues, total: dues.reduce((s, d) => s + d.spent, 0) };
}

/** yyyy-MM of an instant, in IST. */
export const istMonth = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(new Date(iso));

/** Each IST month's total card dues, by the same rule as the current month's. */
export function cardDuesByMonth<A extends CardAccount>(
  cards: A[],
  txns: CardTxn[],
  ctx: Parameters<typeof cardDues>[2],
): Map<string, number> {
  const byMonth = new Map<string, CardTxn[]>();
  for (const t of txns) {
    if (!t.transacted_at) continue;
    const month = istMonth(t.transacted_at);
    const list = byMonth.get(month) ?? [];
    list.push(t);
    byMonth.set(month, list);
  }
  return new Map([...byMonth].map(([month, list]) => [month, cardDues(cards, list, ctx).total]));
}
