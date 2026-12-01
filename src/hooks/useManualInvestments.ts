import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useProfile } from './useProfile';
import type { FdFrequency, FdInterest, FdOnMaturity } from '@/lib/fdMath';

const BACKEND_URL = import.meta.env.VITE_BACKEND_URL;

export interface FdForm {
  asset_id: string;
  /** The convention's bank name. */
  bank: string;
  /** A key of FD_CONVENTIONS: how this bank counts interest. */
  convention: string;
  label?: string;
  principal: number;
  start_date: string;
  maturity_date: string;
  rate: number;
  interest: FdInterest;
  frequency: FdFrequency;
  on_maturity: FdOnMaturity;
  renewed_from?: string;
}

export interface ManualRequest {
  method: 'PUT' | 'POST' | 'DELETE';
  path: string;
  body?: unknown;
}

export const manualRequests = {
  saveFd: (fd: FdForm): ManualRequest => ({ method: 'PUT', path: '/fd', body: fd }),
  closeFd: (assetId: string, date: string, amountReceived: number): ManualRequest => ({
    method: 'POST',
    path: `/fd/${assetId}/close`,
    body: { date, amount_received: amountReceived },
  }),
  reopenFd: (assetId: string): ManualRequest => ({ method: 'DELETE', path: `/fd/${assetId}/close` }),
  saveAccount: (account: {
    asset_id: string;
    asset_class: 'bank' | 'epf';
    name: string;
    bank?: string;
    last4?: string;
  }): ManualRequest => ({ method: 'PUT', path: '/account', body: account }),
  saveBalance: (assetId: string, asOf: string, value: number): ManualRequest => ({
    method: 'PUT',
    path: '/balance',
    body: { asset_id: assetId, as_of: asOf, value },
  }),
  deleteBalance: (assetId: string, asOf: string): ManualRequest => ({
    method: 'DELETE',
    path: `/balance/${assetId}/${asOf}`,
  }),
  deleteAsset: (assetId: string): ManualRequest => ({ method: 'DELETE', path: `/assets/${assetId}` }),
};

export class ManualEntryError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ManualEntryError';
    this.code = code;
  }
}

async function send(apiKey: string, request: ManualRequest): Promise<void> {
  if (!BACKEND_URL) throw new ManualEntryError('not_configured', 'VITE_BACKEND_URL is not configured.');
  let res: Response;
  try {
    res = await fetch(`${BACKEND_URL}/api/investments/manual${request.path}`, {
      method: request.method,
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
    });
  } catch {
    throw new ManualEntryError('network', 'Could not reach the server. Nothing was saved.');
  }
  if (res.ok) return;
  const json = await res.json().catch(() => ({}));
  if (res.status === 401) throw new ManualEntryError('unauthorized', 'The server rejected your API key. Check it in Settings.');
  throw new ManualEntryError(
    typeof json.code === 'string' ? json.code : 'unknown',
    typeof json.error === 'string' ? json.error : 'Could not save that.',
  );
}

/** Sends one request, or several in order, stopping at the first failure. */
export function useManualEntry() {
  const queryClient = useQueryClient();
  const { data: profile } = useProfile();

  return useMutation<void, Error, ManualRequest | ManualRequest[]>({
    mutationFn: async (requests) => {
      const apiKey = profile?.api_key;
      if (!apiKey) throw new ManualEntryError('no_key', 'Missing API key. Set one in Settings.');
      for (const r of Array.isArray(requests) ? requests : [requests]) await send(apiKey, r);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['investments'] });
    },
  });
}
