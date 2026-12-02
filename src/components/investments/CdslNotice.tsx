import { addDays, format, parseISO } from 'date-fns';
import type { CdslCheck } from '@/lib/cdslCheck';
import { day, plural, units } from './format';

const box = 'mb-6 border-l-2 border-warning pl-3 text-xs text-muted-foreground leading-relaxed';
const dayAfter = (d: string) => day(format(addDays(parseISO(d), 1), 'yyyy-MM-dd'));

/** On the Mutual funds page: the latest CDSL statement shows units the records do not have yet. */
export function CdslClassNotice({ check }: { check: CdslCheck | null }) {
  if (!check) return null;
  const since = check.differs.map((d) => d.casAsOf).filter((d): d is string => !!d).sort()[0];
  const parts = [
    check.differs.length > 0 && `${plural(check.differs.length, 'fund')} with different units`,
    check.missing.length > 0 && `${plural(check.missing.length, 'fund')} not on record yet`,
  ].filter(Boolean);
  return (
    <p className={box}>
      Your CDSL statement to <span className="amount text-foreground">{day(check.asOf)}</span> shows {parts.join(' and ')}.
      Request a detailed CAS from <span className="amount text-foreground">{since ? dayAfter(since) : 'your first purchase'}</span>
      ; it will be picked up from Gmail.
    </p>
  );
}

/** On a fund's page: what the latest CDSL statement says about this fund's units. */
export function CdslFundNotice({ check, assetId }: { check: CdslCheck | null; assetId: string }) {
  const d = check?.differs.find((x) => x.assetId === assetId);
  if (!check || !d) return null;
  return (
    <p className={box}>
      Your CDSL statement to <span className="amount text-foreground">{day(check.asOf)}</span> shows{' '}
      <span className="amount text-foreground">{units(d.cdsl)}</span> units; your records show{' '}
      <span className="amount text-foreground">{units(d.recorded)}</span>
      {d.casAsOf && (
        <>
          {' '}
          from the CAS to <span className="amount text-foreground">{day(d.casAsOf)}</span>
        </>
      )}
      . Request a detailed CAS to bring in the change.
    </p>
  );
}
