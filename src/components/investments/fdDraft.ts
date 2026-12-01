import { format } from 'date-fns';
import type { FundHolding } from '@/hooks/useInvestments';
import type { FdForm } from '@/hooks/useManualInvestments';
import { FD_CONVENTIONS, addMonths } from '@/lib/fdMath';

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

/** The stored terms of an FD holding as a form, for editing. */
export function fdDraftFrom(h: FundHolding): FdForm | null {
  const fd = h.fd;
  if (!fd) return null;
  const terms = (h.asset.terms ?? {}) as Record<string, unknown>;
  return {
    asset_id: h.assetId,
    bank: fd.terms.convention.bank,
    convention: fd.terms.convention.id,
    label: typeof terms.label === 'string' ? terms.label : undefined,
    principal: fd.principal,
    start_date: fd.terms.startDate,
    maturity_date: fd.terms.maturityDate,
    rate: fd.terms.ratePercent,
    interest: fd.terms.interest,
    frequency: fd.terms.frequency,
    on_maturity: fd.terms.onMaturity,
    renewed_from: typeof terms.renewed_from === 'string' ? terms.renewed_from : undefined,
  };
}

