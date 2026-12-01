import { describe, expect, it } from 'vitest';
import { bankKey, istDate, istStamp, latestBalanceByKey, latestSmsBalances, resolveAccount, sameBank, smsIsNewer, type SmsBalanceRow } from '../smsBalance';

const row = (id: string, at: string, bank: string | null, last4: string | null, balance: number | string | null): SmsBalanceRow => ({
  id,
  transacted_at: at,
  bank_name: bank,
  account_last4: last4,
  available_balance: balance,
});

describe('bank names', () => {
  it('reduces the names banks and the parser use to one key', () => {
    expect(bankKey('Kotak Mahindra Bank')).toBe('kotak');
    expect(bankKey('Kotak Bank')).toBe('kotak');
    expect(bankKey('Punjab National Bank')).toBe('pnb');
    expect(bankKey('PNB')).toBe('pnb');
    expect(bankKey('State Bank of India')).toBe('sbi');
    expect(bankKey('HSBC India')).toBe('hsbc');
  });

  it('tells a card issuer apart from a bank sharing the same last four digits', () => {
    expect(sameBank('PNB', 'HSBC')).toBe(false);
    expect(sameBank('Kotak Bank', 'ICICI Bank')).toBe(false);
    expect(sameBank('Kotak Bank', 'Kotak Mahindra Bank')).toBe(true);
    expect(sameBank('HDFC', 'HDFC Bank Ltd')).toBe(true);
    expect(sameBank('PNB', null)).toBe(false);
  });
});

describe('latest SMS balance per account', () => {
  const accounts = [
    { id: 'pnb', terms: { bank: 'PNB', last4: '1111' } },
    { id: 'kotak', terms: { bank: 'Kotak Bank', last4: '2222' } },
    { id: 'no-bank', terms: { bank: null, last4: '3333' } },
  ];

  it("takes the newest balance from the account's own bank, ignoring a card with the same digits", () => {
    const rows = [
      row('a', '2026-11-29T05:00:00Z', 'PNB', '1111', '52000.50'),
      row('b', '2026-11-30T09:00:00Z', 'HSBC', '1111', 180000),
      row('c', '2026-11-30T08:30:00Z', 'PNB', '1111', 48750.25),
      row('d', '2026-11-30T10:00:00Z', 'Kotak Mahindra Bank', '9999', 1000),
    ];
    const out = latestSmsBalances(accounts, rows);
    expect(out.get('pnb')).toEqual({ at: '2026-11-30T08:30:00Z', date: '2026-11-30', value: 48750.25, bank: 'PNB' });
    expect(out.has('kotak')).toBe(false);
  });

  it('skips an account entered without its bank, since its last four digits alone could match a card', () => {
    expect(latestSmsBalances(accounts, [row('a', '2026-11-30T08:00:00Z', 'Some Bank', '3333', 500)]).size).toBe(0);
  });

  it("dates an SMS by India's calendar day", () => {
    expect(istDate('2026-11-30T19:00:00Z')).toBe('2026-12-01');
  });
});

describe('SMS against a balance entered by hand', () => {
  const sms = { at: '2026-11-30T08:30:00Z', date: '2026-11-30', value: 100, bank: 'PNB' };

  it('uses the SMS when nothing was entered, or the entry is older', () => {
    expect(smsIsNewer(sms, null)).toBe(true);
    expect(smsIsNewer(sms, { as_of: '2026-11-28', created_at: '2026-11-30T12:00:00Z' })).toBe(true);
  });

  it('keeps a later entry, and on the same day the one recorded last', () => {
    expect(smsIsNewer(sms, { as_of: '2026-12-01', created_at: '2026-12-01T03:00:00Z' })).toBe(false);
    expect(smsIsNewer(sms, { as_of: '2026-11-30', created_at: '2026-11-30T09:00:00Z' })).toBe(false);
    expect(smsIsNewer(sms, { as_of: '2026-11-30', created_at: '2026-11-30T07:00:00Z' })).toBe(true);
  });
});

describe('stated balance per account on the bank accounts page', () => {
  it("keeps each account's newest stated figure, folding merged aliases into their account", () => {
    const merged: Record<string, string> = { 'PNB Bank|1111': 'PNB|1111' };
    const keyOf = (r: SmsBalanceRow) => merged[`${r.bank_name}|${r.account_last4}`] ?? `${r.bank_name}|${r.account_last4}`;
    const out = latestBalanceByKey(
      [
        row('a', '2026-11-28T05:00:00Z', 'PNB', '1111', 40000),
        row('b', '2026-11-30T05:00:00Z', 'PNB Bank', '1111', '41000.5'),
        row('c', '2026-11-30T06:00:00Z', 'HSBC', '1111', 150000),
        row('d', '2026-12-01T06:00:00Z', 'HSBC', '1111', null),
      ],
      keyOf,
    );
    expect(out.get('PNB|1111')).toEqual({ value: 41000.5, at: '2026-11-30T05:00:00Z' });
    expect(out.get('HSBC|1111')).toEqual({ value: 150000, at: '2026-11-30T06:00:00Z' });
  });

  it('stamps the time in India', () => {
    expect(istStamp('2026-12-01T17:20:00Z')).toBe('1 Dec, 22:50');
  });
});

describe('merged accounts', () => {
  const aliases = [
    { source_bank_name: 'Kotak bank', source_account_last4: '9999', target_bank_name: 'Kotak Bank', target_account_last4: '2222' },
    { source_bank_name: 'PNB Bank', source_account_last4: '1111', target_bank_name: 'PNB', target_account_last4: '1111' },
  ];

  it("follows a merge, also when the parser spells the bank differently from the rule", () => {
    expect(resolveAccount('Kotak bank', '9999', aliases)).toEqual({ bank: 'Kotak Bank', last4: '2222' });
    expect(resolveAccount('Kotak Bank', '9999', aliases)).toEqual({ bank: 'Kotak Bank', last4: '2222' });
    expect(resolveAccount('HSBC', '1111', aliases)).toEqual({ bank: 'HSBC', last4: '1111' });
  });

  it("credits a debit card's SMS balance to the account it is merged into, not to a card of another bank", () => {
    const accounts = [
      { id: 'kotak', terms: { bank: 'Kotak Bank', last4: '2222' } },
      { id: 'pnb', terms: { bank: 'PNB', last4: '1111' } },
    ];
    const out = latestSmsBalances(
      accounts,
      [row('a', '2026-11-29T10:00:00Z', 'Kotak Bank', '9999', 61000), row('b', '2026-11-30T10:00:00Z', 'HSBC', '1111', 150000)],
      aliases,
    );
    expect(out.get('kotak')).toMatchObject({ value: 61000, bank: 'Kotak Bank', date: '2026-11-29' });
    expect(out.has('pnb')).toBe(false);
  });

  it("still reads an account's own SMS when its entry is named after a merged-away spelling", () => {
    const out = latestSmsBalances([{ id: 'pnb', terms: { bank: 'PNB Bank', last4: '1111' } }], [row('a', '2026-11-30T10:00:00Z', 'PNB Bank', '1111', 500)], aliases);
    expect(out.get('pnb')?.value).toBe(500);
  });
});
