import { createContext, useContext } from 'react';
import type { FundHolding } from '@/hooks/useInvestments';

export interface InvestmentActions {
  openImport: () => void;
  addFd: () => void;
  editFd: (h: FundHolding) => void;
  closeFd: (h: FundHolding, mode: 'close' | 'renew') => void;
  addBalance: (kind: 'bank' | 'epf', target?: { assetId: string; name: string }) => void;
}

export const InvestmentActionsContext = createContext<InvestmentActions | null>(null);

/** The dialogs InvestmentsLayout hosts, openable from any investment page. */
export function useInvestmentActions(): InvestmentActions {
  const actions = useContext(InvestmentActionsContext);
  if (!actions) throw new Error('useInvestmentActions is only available inside InvestmentsLayout');
  return actions;
}
