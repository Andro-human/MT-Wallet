/** A fund's units in a CDSL statement, which lists units but no amounts. */
export interface CdslHoldingRow {
  isin: string;
  name: string;
  /** yyyy-MM-dd */
  period_end: string;
  units: number;
}

export interface CdslFund {
  assetId: string;
  isin: string;
  name: string;
  /** Units on record, from the ledger. */
  units: number;
  /** yyyy-MM-dd of the latest detailed CAS covering this fund, if any. */
  casAsOf: string | null;
}

export interface CdslCheck {
  /** Period end of the latest CDSL statement. */
  asOf: string;
  /** Funds whose units on record differ from the statement, for funds the statement is newer than the CAS for. */
  differs: { assetId: string; name: string; recorded: number; cdsl: number; casAsOf: string | null }[];
  /** Funds the statement holds that are not on record at all. */
  missing: { isin: string; name: string; units: number }[];
}

const TOLERANCE = 0.001;

/** Where the latest CDSL statement says units changed since the last CAS. A fund the statement no
 *  longer lists counts as zero only if an earlier statement listed it. Null when nothing differs. */
export function cdslCheck(rows: CdslHoldingRow[], funds: CdslFund[]): CdslCheck | null {
  if (rows.length === 0) return null;
  const asOf = rows.reduce((m, r) => (r.period_end > m ? r.period_end : m), '');
  const latest = new Map<string, { name: string; units: number }>();
  for (const r of rows) {
    if (r.period_end !== asOf) continue;
    const seen = latest.get(r.isin);
    latest.set(r.isin, { name: seen?.name ?? r.name, units: (seen?.units ?? 0) + Number(r.units) });
  }
  const everSeen = new Set(rows.map((r) => r.isin));

  const differs: CdslCheck['differs'] = [];
  for (const f of funds) {
    if (f.casAsOf !== null && f.casAsOf >= asOf) continue;
    const cdsl = latest.get(f.isin)?.units ?? (everSeen.has(f.isin) ? 0 : null);
    if (cdsl === null || Math.abs(cdsl - f.units) <= TOLERANCE) continue;
    differs.push({ assetId: f.assetId, name: f.name, recorded: f.units, cdsl, casAsOf: f.casAsOf });
  }
  const recorded = new Set(funds.map((f) => f.isin));
  const missing = [...latest]
    .filter(([isin, h]) => !recorded.has(isin) && h.units > TOLERANCE)
    .map(([isin, h]) => ({ isin, name: h.name, units: h.units }));
  return differs.length || missing.length ? { asOf, differs, missing } : null;
}
