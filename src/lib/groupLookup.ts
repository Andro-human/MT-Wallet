/** Resolves a transaction's group from its group_id; null when ungrouped or unknown. */
export function makeGroupFor<G extends { id: string }>(groups: readonly G[]) {
  const byId = new Map(groups.map((g) => [g.id, g]));
  return (txn: { group_id?: string | null }): G | null =>
    txn.group_id ? byId.get(txn.group_id) ?? null : null;
}
