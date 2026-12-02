import { format } from 'date-fns';
import type { AssetClassKey, AssetTransactionRow } from '@/hooks/useInvestments';
import { formatINR } from '@/lib/formatCurrency';

export const day = (d: string) => format(new Date(`${d}T12:00:00`), 'd MMM yyyy');
export const rupee = (n: number) => formatINR(Math.round(n), false);
export const signedRupee = (n: number) => `${n > 0 ? '+' : ''}${rupee(n)}`;
export const percent = (rate: number) => `${rate > 0 ? '+' : ''}${(rate * 100).toFixed(1)}%`;
export const xirrPercent = (rate: number) => `${rate > 0 ? '+' : ''}${(rate * 100).toFixed(2)}%`;
export const units = (n: number, places = 3) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: places, maximumFractionDigits: places });
/** Coins are exact to 8 decimals; funds and shares read at 3. */
export const unitPlaces = (assetClass: string) => (assetClass === 'crypto' ? 8 : 3);
export const navPrice = (n: number) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
/** Paise for a market price; a coin under ₹1 keeps 4 significant digits so it does not read as 0.00. */
export const marketPrice = (n: number) =>
  Math.abs(n) >= 1
    ? n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : n.toLocaleString('en-IN', { maximumSignificantDigits: 4 });
/** The 1D window's start: "since yesterday" or "since 28 Nov". */
export const since = (d: string, today = new Date()) => {
  const yesterday = format(new Date(today.getTime() - 86_400_000), 'yyyy-MM-dd');
  return d === yesterday ? 'since yesterday' : `since ${format(new Date(`${d}T12:00:00`), 'd MMM')}`;
};
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const dollars = (n: number) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const signedDollars = (n: number) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${dollars(Math.abs(n))}`;

/** Gains are gold; a loss stays in ink, since red is reserved. */
export const gainTone = (n: number | null) => (n !== null && n > 0 ? 'text-gold' : 'text-foreground');

const TYPE_LABEL: Record<string, string> = {
  buy: 'buy',
  sell: 'sell',
  switch_in: 'switch in',
  switch_out: 'switch out',
  dividend_payout: 'dividend',
  dividend_reinvest: 'dividend reinvested',
  tax: 'tax',
  reversal: 'reversal',
  contribution: 'contribution',
  interest: 'interest',
  fee: 'fee',
  fd_close: 'closed',
  withdrawal: 'withdrawal',
  transfer_in: 'transfer in',
  transfer_out: 'transfer out',
};

const TAX_LABEL: Record<string, string> = {
  STAMP_DUTY_TAX: 'stamp duty',
  STT_TAX: 'STT',
  TDS_TAX: 'TDS',
};

const SHARE_LABEL: Record<string, string> = {
  employee: 'your share',
  employer: "employer's share",
  pension: 'pension (EPS)',
};

const shortDay = (d: string) => format(new Date(`${d}T12:00:00`), 'd MMM');

export const typeLabel = (t: AssetTransactionRow) => {
  const base = (t.txn_type === 'tax' && t.raw_type && TAX_LABEL[t.raw_type]) || TYPE_LABEL[t.txn_type] || t.txn_type;
  if (t.estimated) {
    const credited = t.estimated.creditDate !== t.estimated.navDate ? ` · credited ${shortDay(t.estimated.creditDate)}` : '';
    return `est. ${base}${credited} · NAV of ${shortDay(t.estimated.navDate)}`;
  }
  const share = t.source_kind === 'epf_passbook' && t.raw_type ? SHARE_LABEL[t.raw_type] : undefined;
  return share ? `${base} · ${share}` : base;
};

export const HOLDING_NOUN: Record<AssetClassKey, { held: string; closed: string }> = {
  mutual_fund: { held: 'fund', closed: 'fully redeemed fund' },
  in_stock: { held: 'holding', closed: 'sold holding' },
  us_stock: { held: 'holding', closed: 'sold holding' },
  crypto: { held: 'coin', closed: 'sold coin' },
  fd: { held: 'deposit', closed: 'closed deposit' },
  epf: { held: 'account', closed: 'empty account' },
  bank: { held: 'account', closed: 'account without a balance' },
};

/** Classes valued from a market price, with "holdings as of" and "prices as of" dates. */
export const PRICED: ReadonlySet<AssetClassKey> = new Set(['mutual_fund', 'in_stock', 'us_stock', 'crypto']);
