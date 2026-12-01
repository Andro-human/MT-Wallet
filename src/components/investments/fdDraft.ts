import { format } from 'date-fns';
import type { FundHolding } from '@/hooks/useInvestments';
import type { FdForm } from '@/hooks/useManualInvestments';
import { FD_CONVENTIONS, addMonths, conventionFor } from '@/lib/fdMath';

export const today = () => format(new Date(), 'yyyy-MM-dd');

export const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export function newFdDraft(): FdForm {
  return {
    asset_id: crypto.randomUUID(),
    bank: FD_CONVENTIONS.kotak.bank,
    convention: FD_CONVENTIONS.kotak.id,
    principal: 0,
    start_date: today(),
    maturity_date: addMonths(today(), 12),
    rate: 0,
    interest: 'cumulative',
    frequency: 'quarterly',
    on_maturity: 'pay',
  };
}

const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;

/** The stored terms of an FD holding as a form, for editing. Terms that no
 *  longer parse are offered raw, so the deposit can still be corrected. */
export function fdDraftFrom(h: FundHolding): FdForm {
  const terms = (h.asset.terms ?? {}) as Record<string, unknown>;
  const fd = h.fd;
  if (fd) {
    return {
      asset_id: h.assetId,
      bank: fd.terms.convention.bank,
      convention: fd.terms.convention.id,
      label: text(terms.label),
      principal: fd.principal,
      start_date: fd.terms.startDate,
      maturity_date: fd.terms.maturityDate,
      rate: fd.terms.ratePercent,
      interest: fd.terms.interest,
      frequency: fd.terms.frequency,
      on_maturity: fd.terms.onMaturity,
      renewed_from: text(terms.renewed_from),
    };
  }
  const blank = newFdDraft();
  const convention = conventionFor(terms.convention) ?? FD_CONVENTIONS.kotak;
  const principal = h.ledger
    .filter((t) => t.txn_type === 'contribution')
    .reduce((sum, t) => sum + Number(t.amount ?? 0), 0);
  return {
    ...blank,
    asset_id: h.assetId,
    bank: convention.bank,
    convention: convention.id,
    label: text(terms.label),
    principal,
    start_date: text(terms.start_date) ?? blank.start_date,
    maturity_date: text(terms.maturity_date) ?? blank.maturity_date,
    rate: Number(terms.rate) > 0 ? Number(terms.rate) : 0,
    interest: oneOf(terms.interest, ['cumulative', 'simple', 'payout'] as const, 'cumulative'),
    frequency: oneOf(terms.frequency, ['monthly', 'quarterly', 'half_yearly', 'yearly'] as const, 'quarterly'),
    on_maturity: oneOf(terms.on_maturity, ['pay', 'renew_principal', 'renew_all'] as const, 'pay'),
    renewed_from: text(terms.renewed_from),
  };
}
