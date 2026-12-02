import { addDays, format, parseISO } from 'date-fns';
import type { CdslCheck } from '@/lib/cdslCheck';
import type { AwaitingCas, PortfolioTotals } from '@/lib/investmentMath';
import { day, plural, rupee, units } from './format';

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

/** Under a totals strip: what the figures take from CDSL until the next CAS. */
export function CdslTotalsNote({ totals, className }: { totals: PortfolioTotals; className?: string }) {
  if (totals.estimatedCount === 0 && totals.awaitingCasCount === 0) return null;
  return (
    <div className={className}>
      {totals.estimatedCount > 0 && (
        <p>
          Includes <span className="amount text-foreground">{rupee(totals.estimatedAmount)}</span> estimated from{' '}
          {plural(totals.estimatedCount, 'CDSL row')} until your next CAS.
        </p>
      )}
      {totals.awaitingCasCount > 0 && (
        <p>
          {plural(totals.awaitingCasCount, 'fund')} valued from CDSL units and left out of invested value and returns until
          your next CAS.
        </p>
      )}
    </div>
  );
}

const AWAITING_REASON: Record<AwaitingCas['reason'], string> = {
  no_nav: 'a NAV for its new units is not available yet',
  other_movement: 'CDSL shows a move that is not a purchase or redemption',
  several_folios: 'a redemption could have come from more than one folio',
};

/** On a fund's page: valued from CDSL while its moves since the CAS wait to be costed. */
export function AwaitingCasNote({ awaiting }: { awaiting: AwaitingCas }) {
  return (
    <p className="mt-1.5 text-2xs text-muted-foreground">
      CAS says <span className="amount">{units(awaiting.casUnits)}</span> units as of {day(awaiting.casAsOf)}, CDSL says{' '}
      <span className="amount">{units(awaiting.cdslUnits)}</span> as of {day(awaiting.cdslAsOf)}. Valued at CDSL's units and
      left out of invested value and returns until your next CAS: {AWAITING_REASON[awaiting.reason]}.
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

/** Under a totals strip: every holding the totals leave out or estimate, and why. */
export function TotalsNotes({ totals, className }: { totals: PortfolioTotals; className?: string }) {
  return (
    <div className={className}>
      {totals.valueOnlyCount > 0 && (
        <p>
          {plural(totals.valueOnlyCount, 'balance')} entered by hand{' '}
          {totals.valueOnlyCount === 1 ? 'counts' : 'count'} toward value only, since a balance alone has no
          contribution history.
        </p>
      )}
      {totals.excludedCount > 0 && (
        <p>
          {plural(totals.excludedCount, 'holding')} left out of invested value, returns and XIRR because{' '}
          {totals.excludedCount === 1 ? 'its' : 'their'} purchase history is incomplete.
          {totals.excludedCount > totals.excludedNoValueCount &&
            (totals.excludedCount === 1 ? ' It still counts toward current value.' : ' Those with a value still count toward current value.')}
        </p>
      )}
      {totals.excludedNoValueCount > 0 && (
        <p>
          {plural(totals.excludedNoValueCount, 'holding')} {totals.excludedNoValueCount === 1 ? 'has' : 'have'} no value
          either: sales were imported without the purchases before them, or a deposit's terms could not be read. Import a
          statement that covers the earlier purchases.
        </p>
      )}
      <CdslTotalsNote totals={totals} className="space-y-1" />
      {totals.unpricedCount > 0 && (
        <p>
          {plural(totals.unpricedCount, 'holding')} without a price yet, left out of current value, invested value and
          returns until priced. XIRR is withheld.
        </p>
      )}
    </div>
  );
}
