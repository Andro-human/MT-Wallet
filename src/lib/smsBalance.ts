/** A transaction whose SMS stated the account's balance (or a card's available limit). */
export interface SmsBalanceRow {
  id: string;
  transacted_at: string;
  account_last4: string | null;
  bank_name: string | null;
  available_balance: number | string | null;
}

export interface SmsBalance {
  /** ISO timestamp of the transaction. */
  at: string;
  /** yyyy-MM-dd in India. */
  date: string;
  value: number;
  bank: string | null;
}

export interface BankAccount {
  id: string;
  terms: Record<string, unknown> | null;
}

const STOP_WORDS = new Set(['bank', 'ltd', 'limited', 'india', 'the', 'co', 'of']);
const ALIASES: Record<string, string> = {
  punjabnational: 'pnb',
  kotakmahindra: 'kotak',
  state: 'sbi',
  idfcfirst: 'idfc',
  baroda: 'bob',
};

/** "Kotak Mahindra Bank" and "Kotak Bank" both become "kotak". */
export function bankKey(name: string | null | undefined): string {
  const joined = (name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && !STOP_WORDS.has(w))
    .join('');
  return ALIASES[joined] ?? joined;
}

/** Last four digits alone are not enough: a card and an account can share them. */
export function sameBank(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = bankKey(a);
  const y = bankKey(b);
  if (x.length < 2 || y.length < 2) return false;
  return x === y || (Math.min(x.length, y.length) >= 3 && (x.startsWith(y) || y.startsWith(x)));
}

/** "1 Dec, 22:50" in India. */
export const istStamp = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

/** The newest stated balance per account key, newest rows first in `rows`. */
export function latestBalanceByKey<K>(
  rows: SmsBalanceRow[],
  keyOf: (row: SmsBalanceRow) => K,
): Map<K, { value: number; at: string }> {
  const out = new Map<K, { value: number; at: string }>();
  const newestFirst = [...rows].sort((a, b) => Date.parse(b.transacted_at) - Date.parse(a.transacted_at));
  for (const row of newestFirst) {
    const value = Number(row.available_balance);
    if (row.available_balance === null || !Number.isFinite(value)) continue;
    const key = keyOf(row);
    if (!out.has(key)) out.set(key, { value, at: row.transacted_at });
  }
  return out;
}

export const istDate = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(iso));

/** The newest SMS balance for each bank account that names both its bank and last four digits. */
export function latestSmsBalances(accounts: BankAccount[], rows: SmsBalanceRow[]): Map<string, SmsBalance> {
  const out = new Map<string, SmsBalance>();
  const newestFirst = [...rows].sort((a, b) => Date.parse(b.transacted_at) - Date.parse(a.transacted_at));
  for (const account of accounts) {
    const last4 = typeof account.terms?.last4 === 'string' ? account.terms.last4 : null;
    const bank = typeof account.terms?.bank === 'string' ? account.terms.bank : null;
    if (!last4 || !bank) continue;
    const hit = newestFirst.find(
      (r) => r.account_last4 === last4 && sameBank(bank, r.bank_name) && Number.isFinite(Number(r.available_balance)),
    );
    if (hit) {
      out.set(account.id, { at: hit.transacted_at, date: istDate(hit.transacted_at), value: Number(hit.available_balance), bank: hit.bank_name });
    }
  }
  return out;
}

/** The newer of the two wins; on the same day, the one recorded later. */
export function smsIsNewer(sms: SmsBalance, manual: { as_of: string; created_at?: string | null } | null): boolean {
  if (!manual) return true;
  if (sms.date !== manual.as_of) return sms.date > manual.as_of;
  return !manual.created_at || Date.parse(sms.at) > Date.parse(manual.created_at);
}
