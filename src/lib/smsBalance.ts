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

export interface AccountAlias {
  source_bank_name: string;
  source_account_last4: string;
  target_bank_name: string;
  target_account_last4: string;
}

/**
 * Follows the Bank Accounts page's merges. A debit card's alerts carry the
 * card's last four digits, merged there into the account's. An exact rule wins;
 * otherwise a rule with the same digits and a matching bank name, since the
 * parser spells one bank several ways ("Kotak Bank", "Kotak bank").
 */
export function resolveAccount(
  bank: string | null,
  last4: string | null,
  aliases: AccountAlias[],
): { bank: string | null; last4: string | null } {
  let current = { bank, last4 };
  for (let hop = 0; hop < 5; hop++) {
    const rule =
      aliases.find((a) => a.source_bank_name === current.bank && a.source_account_last4 === current.last4) ??
      aliases.find((a) => a.source_account_last4 === current.last4 && sameBank(a.source_bank_name, current.bank));
    if (!rule || (rule.target_bank_name === current.bank && rule.target_account_last4 === current.last4)) break;
    current = { bank: rule.target_bank_name, last4: rule.target_account_last4 };
  }
  return current;
}

export const istDate = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(iso));

/** The newest SMS balance for each bank account that names both its bank and last four digits. */
export function latestSmsBalances(
  accounts: BankAccount[],
  rows: SmsBalanceRow[],
  aliases: AccountAlias[] = [],
): Map<string, SmsBalance> {
  const out = new Map<string, SmsBalance>();
  const newestFirst = [...rows]
    .sort((a, b) => Date.parse(b.transacted_at) - Date.parse(a.transacted_at))
    .map((r) => {
      const resolved = resolveAccount(r.bank_name, r.account_last4, aliases);
      return { ...r, merged: resolved };
    });
  for (const account of accounts) {
    const last4 = typeof account.terms?.last4 === 'string' ? account.terms.last4 : null;
    const bank = typeof account.terms?.bank === 'string' ? account.terms.bank : null;
    if (!last4 || !bank) continue;
    const isThis = (digits: string | null, name: string | null) => digits === last4 && sameBank(bank, name);
    const hit = newestFirst.find(
      (r) =>
        (isThis(r.account_last4, r.bank_name) || isThis(r.merged.last4, r.merged.bank)) &&
        Number.isFinite(Number(r.available_balance)),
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
