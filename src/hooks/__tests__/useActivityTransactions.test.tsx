import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { useActivityTransactions } from '../useActivityTransactions';
import { useTransactions, type TransactionFilters } from '../useTransactions';
import { transactionPartsQueryKey } from '../useTransactionParts';
import { groupParts, type TransactionPart } from '@/lib/splitMath';

type Row = Record<string, unknown> & { id: string; transacted_at: string; category_id: string | null };
type Op = [method: string, ...args: unknown[]];
interface Request {
  table: string;
  ops: Op[];
}

const db = vi.hoisted(() => ({
  requests: [] as { table: string; ops: [string, ...unknown[]][] }[],
  respond: (_request: { table: string; ops: [string, ...unknown[]][] }): unknown => ({ data: [], error: null }),
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }));
vi.mock('@/integrations/supabase/client', () => {
  const chained = ['select', 'eq', 'order', 'gte', 'lte', 'or', 'is', 'in'];
  const send = (request: { table: string; ops: [string, ...unknown[]][] }) => {
    db.requests.push(request);
    return Promise.resolve(db.respond(request));
  };
  return {
    supabase: {
      from: (table: string) => {
        const ops: [string, ...unknown[]][] = [];
        const builder: Record<string, unknown> = {};
        for (const method of chained) {
          builder[method] = (...args: unknown[]) => {
            ops.push([method, ...args]);
            return builder;
          };
        }
        builder.limit = (n: number) => send({ table, ops: [...ops, ['limit', n]] });
        builder.range = (from: number, to: number) => send({ table, ops: [...ops, ['range', from, to]] });
        builder.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
          send({ table, ops: [...ops] }).then(resolve, reject);
        return builder;
      },
    },
  };
});

const FOOD = 'cat-food';
const GROCERY = 'cat-grocery';
const HOME = 'cat-home';

const row = (id: string, day: string, category_id: string | null, over: Record<string, unknown> = {}): Row => ({
  id,
  transacted_at: `2026-09-${day}T10:00:00+00:00`,
  category_id,
  direction: 'debit',
  amount: 100,
  ...over,
});

const part = (transaction_id: string, position: number, category_id: string | null): TransactionPart => ({
  id: `${transaction_id}-${position}`,
  transaction_id,
  position,
  label: `item ${position}`,
  category_id,
  amount: 50,
  amount_entered: true,
});

const find = (request: Request, method: string, column?: string) =>
  request.ops.find((op) => op[0] === method && (column === undefined || op[1] === column));

/** Answers a transactions request the way the database would for the filters this hook sends. */
const answer = (rows: Row[]) => (request: Request) => {
  const categoryEq = find(request, 'eq', 'category_id');
  const categoryNull = find(request, 'is', 'category_id');
  const ids = find(request, 'in', 'id');
  const limit = find(request, 'limit');
  const data = rows
    .filter((r) => !categoryEq || r.category_id === categoryEq[2])
    .filter((r) => !categoryNull || r.category_id === null)
    .filter((r) => !ids || (ids[2] as string[]).includes(r.id))
    .sort((a, b) => (a.transacted_at < b.transacted_at ? 1 : -1));
  return { data: limit ? data.slice(0, limit[1] as number) : data, error: null };
};

const ROWS = [
  row('lunch', '09', FOOD),
  row('order', '07', GROCERY),
  row('drifted', '05', FOOD),
  row('veg', '03', GROCERY),
  row('loose', '02', null),
];

const PARTS = [
  part('order', 0, GROCERY),
  part('order', 1, FOOD),
  part('order', 2, null),
  part('drifted', 0, GROCERY),
  part('drifted', 1, HOME),
];

let client: QueryClient;
let releaseParts: () => void;

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

const listRequests = () => db.requests.filter((r) => r.table === 'transactions');

/** `held` keeps the parts request open until `releaseParts()` is called. */
const serve = (rows: Row[], parts: TransactionPart[], held = false) => {
  const gate = new Promise<void>((resolve) => {
    releaseParts = resolve;
  });
  db.respond = (request) => {
    if (request.table === 'transaction_parts') {
      const reply = { data: parts, error: null };
      return held ? gate.then(() => reply) : reply;
    }
    return answer(rows)(request);
  };
};

const view = (filters: Omit<TransactionFilters, 'splitIds'>) =>
  renderHook(() => useActivityTransactions(filters), { wrapper });

describe('useActivityTransactions', () => {
  beforeEach(() => {
    db.requests.length = 0;
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  it('opened cold under a category, waits for the parts before asking for the list', async () => {
    serve(ROWS, PARTS, true);
    const { result } = view({ categoryId: FOOD });

    await waitFor(() => expect(db.requests.some((r) => r.table === 'transaction_parts')).toBe(true));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(listRequests()).toHaveLength(0);
    expect(result.current.isLoading).toBe(true);

    releaseParts();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const [own, byId] = listRequests();
    expect(find(own, 'eq', 'category_id')).toEqual(['eq', 'category_id', FOOD]);
    expect(find(byId, 'in', 'id')).toEqual(['in', 'id', ['order']]);
    expect(find(byId, 'eq', 'category_id')).toBeUndefined();
    expect(listRequests()).toHaveLength(2);
  });

  it('lists a split transaction under a category its own category does not name, newest first', async () => {
    serve(ROWS, PARTS);
    const { result } = view({ categoryId: FOOD });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.transactions.map((t) => t.id)).toEqual(['lunch', 'order']);
    expect(result.current.categoryKey).toBe(FOOD);
  });

  it('drops a split transaction whose own category says this one but whose parts do not', async () => {
    serve(ROWS, PARTS);
    const { result } = view({ categoryId: FOOD });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.transactions.map((t) => t.id)).not.toContain('drifted');

    const grocery = view({ categoryId: GROCERY });
    await waitFor(() => expect(grocery.result.current.isLoading).toBe(false));
    expect(grocery.result.current.transactions.map((t) => t.id)).toEqual(['order', 'drifted', 'veg']);
  });

  it('the uncategorised view takes a split with a part that has no category', async () => {
    serve(ROWS, PARTS);
    const { result } = view({ uncategorized: true });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.transactions.map((t) => t.id)).toEqual(['order', 'loose']);
    expect(find(listRequests()[0], 'is', 'category_id')).toEqual(['is', 'category_id', null]);
  });

  it('asks for the list again when a split is saved', async () => {
    serve(ROWS, PARTS);
    const { result } = view({ categoryId: HOME });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.transactions.map((t) => t.id)).toEqual(['drifted']);
    const before = listRequests().length;

    act(() => {
      client.setQueryData(
        transactionPartsQueryKey('user-1'),
        groupParts([...PARTS, part('veg', 0, GROCERY), part('veg', 1, HOME)]),
      );
    });

    await waitFor(() => expect(result.current.transactions.map((t) => t.id)).toEqual(['drifted', 'veg']));
    const byId = listRequests().slice(before).find((r) => find(r, 'in', 'id'));
    expect(find(byId!, 'in', 'id')).toEqual(['in', 'id', ['drifted', 'veg']]);
  });

  it('without a category filter neither waits for the parts nor sends any ids', async () => {
    serve(ROWS, PARTS, true);
    const { result } = view({ direction: 'debit' });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.transactions).toHaveLength(ROWS.length);
    expect(result.current.categoryKey).toBeNull();
    expect(listRequests().every((r) => !find(r, 'in', 'id'))).toBe(true);
    releaseParts();
  });
});

describe('useTransactions with split ids', () => {
  beforeEach(() => {
    db.requests.length = 0;
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  it('sends the ids a hundred at a time, each with the other filters and none with the category', async () => {
    const splitIds = Array.from({ length: 250 }, (_, i) => `s${String(i).padStart(3, '0')}`);
    serve(ROWS, []);
    const { result } = renderHook(
      () =>
        useTransactions({
          categoryId: FOOD,
          direction: 'debit',
          startDate: new Date('2026-09-01T00:00:00Z'),
          splitIds,
        }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const byId = listRequests().filter((r) => find(r, 'in', 'id'));
    expect(byId.map((r) => (find(r, 'in', 'id')![2] as string[]).length)).toEqual([100, 100, 50]);
    for (const request of byId) {
      expect(find(request, 'eq', 'category_id')).toBeUndefined();
      expect(find(request, 'eq', 'direction')).toEqual(['eq', 'direction', 'debit']);
      expect(find(request, 'gte', 'transacted_at')).toEqual(['gte', 'transacted_at', '2026-09-01T00:00:00.000Z']);
    }
  });

  it('keeps a row both requests return once, and holds to the limit after merging', async () => {
    serve(ROWS, []);
    const { result } = renderHook(
      () => useTransactions({ categoryId: FOOD, splitIds: ['order', 'lunch', 'veg'], limit: 2 }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data!.map((t) => t.id)).toEqual(['lunch', 'order']);
  });

  it('ignores the ids when no category filter is set', async () => {
    serve(ROWS, []);
    const { result } = renderHook(() => useTransactions({ direction: 'debit', splitIds: ['order'] }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(listRequests().every((r) => !find(r, 'in', 'id'))).toBe(true);
  });

  it('makes no request while it is told to wait', async () => {
    serve(ROWS, []);
    renderHook(() => useTransactions({ categoryId: FOOD }, { enabled: false }), { wrapper });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(listRequests()).toHaveLength(0);
  });
});
