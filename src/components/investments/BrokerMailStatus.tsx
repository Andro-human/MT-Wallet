import { useEffect, useState } from 'react';
import { addDays, format, formatDistanceToNowStrict, parseISO } from 'date-fns';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  useBrokerMail,
  useCheckBrokerMailNow,
  usePickBrokerMailStock,
  useRetryBrokerMail,
  useRefreshOnImport,
  useStatementPassword,
  type BrokerMailRow,
} from '@/hooks/useBrokerMail';

interface Props {
  usStocks: { identityKey: string; label: string }[];
  className?: string;
}

const day = (iso: string) => format(new Date(iso), 'd MMM yyyy');
/** A run lasts at most 5 minutes; stop fast refreshing after this even if no result arrives. */
const CHECK_TIMEOUT_MS = 6 * 60 * 1000;
const smallButton =
  'h-7 px-2.5 rounded-md border border-border text-xs hover:bg-muted/30 disabled:opacity-50 transition-colors';

function describe(row: BrokerMailRow, lastCasEnd: string | null): string {
  const what =
    row.kind === 'cams_cas'
      ? `CAMS statement of ${day(row.internal_date)}`
      : row.kind === 'cdsl_cas'
        ? `CDSL statement of ${day(row.internal_date)}`
        : row.kind === 'groww_contract_note'
          ? `Groww contract note of ${day(row.internal_date)}`
          : row.kind === 'indmoney_dividend'
            ? `INDmoney dividend${row.payload.dividend?.amount ? ` of $${row.payload.dividend.amount}` : ''}`
            : row.kind === 'indmoney_order'
              ? `INDmoney ${row.payload.order?.side === 'SELL' ? 'sell' : 'buy'} order${row.payload.order?.amount ? ` for $${row.payload.order.amount}` : ''}`
              : `Broker email of ${day(row.internal_date)}`;
  switch (row.code) {
    case 'unknown_security':
      return `${what}: which stock is "${row.payload.name}"?`;
    case 'no_parser':
      return `${what}: not read automatically yet. Import your INDmoney trades report to record it.`;
    case 'statement_password':
      return `${what} did not open with your PAN. Enter the password you set when you requested it; it is used once and not kept.`;
    case 'not_owner':
      return `${what} includes folios or accounts not registered to your PAN, so nothing was imported.`;
    case 'units_mismatch':
      return `${what} does not reach back far enough to match your records. Request a detailed CAS from ${
        lastCasEnd ? day(addDays(parseISO(lastCasEnd), 1).toISOString()) : 'your first purchase'
      } and it will be picked up.`;
    case 'unexpected_kind':
      return `${what} carried a different kind of file than expected, so nothing was imported.`;
    case 'parser_warnings':
    case 'unreadable':
    case 'no_period':
    case 'units_do_not_add_up':
    case 'units_do_not_chain':
    case 'holdings_differ':
      return `${what} could not be read reliably, so nothing was written. Upload it on this page to see why.`;
    case 'bad_password':
      return `${what} could not be opened. The backend's GROWW_PDF_PASSWORD is missing or wrong.`;
    case 'key_mismatch':
    case 'upgrade_mismatch':
    case 'account_mismatch':
      return `${what} disagrees with the Groww order history already imported, so nothing was written.`;
    case 'checks_failed':
    case 'unsupported_layout':
    case 'unsupported_day':
      return `${what} could not be imported: its figures did not pass the checks. Nothing was written.`;
    case 'bse_order_truncated':
      return `${what} has a BSE order number cut short that the imported Groww order history does not complete. Import the order history, then requeue it.`;
    case 'commission_out_of_range':
      return `${what}: the commission it implies is outside the expected range, so it was not recorded.`;
    case 'transient_error':
    case 'fx_unavailable':
      return `${what} kept failing for a day and was set aside.`;
    default:
      return `${what} could not be imported (${row.code ?? 'unknown reason'}).`;
  }
}

function StatementPassword({ row }: { row: BrokerMailRow }) {
  const [password, setPassword] = useState('');
  const submit = useStatementPassword();
  return (
    <form
      className="mt-1.5 flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit.mutate({ queueId: row.id, password }, { onSettled: () => setPassword('') });
      }}
    >
      <input
        type="password"
        autoComplete="off"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        placeholder="Statement password"
        aria-label="Statement password"
        className="h-8 w-48 rounded-md border border-border bg-transparent px-2 text-xs"
      />
      <button type="submit" disabled={!password || submit.isPending} className={smallButton}>
        {submit.isPending ? 'Importing...' : 'Import'}
      </button>
      {submit.isError && <span className="text-2xs text-warning">{submit.error.message}</span>}
    </form>
  );
}

function Pick({ row, usStocks }: { row: BrokerMailRow; usStocks: Props['usStocks'] }) {
  const [choice, setChoice] = useState('');
  const pick = usePickBrokerMailStock();
  return (
    <div className="mt-1.5 flex items-center gap-2">
      <Select value={choice} onValueChange={setChoice} disabled={pick.isPending}>
        <SelectTrigger aria-label="Stock this order is for" className="h-8 w-48 text-xs">
          <SelectValue placeholder="Choose the stock" />
        </SelectTrigger>
        <SelectContent>
          {usStocks.map((s) => (
            <SelectItem key={s.identityKey} value={s.identityKey} className="text-xs">
              {s.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <button
        onClick={() => pick.mutate({ queueId: row.id, identityKey: choice })}
        disabled={!choice || pick.isPending}
        className="h-8 px-3 rounded-md border border-border text-xs hover:bg-muted/30 disabled:opacity-50 transition-colors"
      >
        {pick.isPending ? 'Saving...' : 'Save'}
      </button>
      {pick.isError && <span className="text-2xs text-warning">{pick.error.message}</span>}
    </div>
  );
}

/**
 * Broker emails picked up from Gmail. Quiet when all is well: one line saying
 * when the label was last read. Anything waiting on the owner or set aside is
 * listed with a plain reason, so a dead Gmail token or a refused note shows
 * here rather than as a quiet week.
 */
export function BrokerMailStatus({ usStocks, className = 'mt-10' }: Props) {
  const [checkingSince, setCheckingSince] = useState<number | null>(null);
  const { data } = useBrokerMail(checkingSince !== null);
  useRefreshOnImport(data?.lastProcessed);
  const checkNow = useCheckBrokerMailNow();
  const retry = useRetryBrokerMail();

  const lastRunAt = data?.lastRunAt ? Date.parse(data.lastRunAt) : null;
  useEffect(() => {
    if (checkingSince === null) return;
    if (lastRunAt !== null && lastRunAt >= checkingSince && (data?.pendingCount ?? 0) === 0) {
      setCheckingSince(null);
      return;
    }
    const timer = setTimeout(() => setCheckingSince(null), checkingSince + CHECK_TIMEOUT_MS - Date.now());
    return () => clearTimeout(timer);
  }, [checkingSince, lastRunAt, data?.pendingCount]);

  if (!data || (!data.lastSweep && !data.sweepError && data.attention.length === 0)) return null;

  const checking = checkingSince !== null || checkNow.isPending;
  const startCheck = () =>
    checkNow.mutate(undefined, { onSuccess: () => setCheckingSince(Date.now()) });
  const retryRow = (row: BrokerMailRow) =>
    retry.mutate({ queueId: row.id }, { onSuccess: () => setCheckingSince(Date.now()) });

  return (
    <section className={className}>
      <div className="flex items-end justify-between gap-3 border-b border-border/60 pb-1.5">
        <h2 className="text-2xs font-mono uppercase tracking-widest text-muted-foreground">Broker and statement emails</h2>
        <button onClick={startCheck} disabled={checking} className={smallButton}>
          {checking ? 'Checking...' : 'Check now'}
        </button>
      </div>
      <p className="mt-1 text-2xs text-muted-foreground">
        {data.sweepError ? (
          <span className="text-warning">Gmail could not be read on the last try ({data.sweepError}).</span>
        ) : data.lastSweep ? (
          <>
            Checked <span className="amount text-foreground">{formatDistanceToNowStrict(new Date(data.lastSweep))} ago</span>
          </>
        ) : null}
        {data.lastProcessed && (
          <>
            {' · '}last imported{' '}
            <span className="amount text-foreground">{day(data.lastProcessed.internal_date)}</span>
          </>
        )}
        {data.lastCasEnd && (
          <>
            {' · '}CAS to <span className="amount text-foreground">{day(data.lastCasEnd)}</span>
          </>
        )}
        {data.lastCdslEnd && (
          <>
            {' · '}CDSL to <span className="amount text-foreground">{day(data.lastCdslEnd)}</span>
          </>
        )}
        {data.pendingCount > 0 && <> · {data.pendingCount} in progress</>}
      </p>
      {checkNow.isError && <p className="mt-1 text-2xs text-warning">{checkNow.error.message}</p>}
      {data.attention.length > 0 && (
        <ul className="mt-3 space-y-2.5 border-l-2 border-warning pl-3">
          {data.attention.map((row) => (
            <li key={row.id} className="text-sm text-muted-foreground leading-relaxed">
              {describe(row, data.lastCasEnd)}
              {row.code === 'unknown_security' && usStocks.length > 0 && <Pick row={row} usStocks={usStocks} />}
              {row.code === 'statement_password' && <StatementPassword row={row} />}
              {row.status === 'failed' && row.code !== 'statement_password' && (
                <div className="mt-1.5 flex items-center gap-2">
                  <button
                    onClick={() => retryRow(row)}
                    disabled={retry.isPending && retry.variables?.queueId === row.id}
                    className={smallButton}
                  >
                    {retry.isPending && retry.variables?.queueId === row.id ? 'Retrying...' : 'Retry'}
                  </button>
                  {retry.isError && retry.variables?.queueId === row.id && (
                    <span className="text-2xs text-warning">{retry.error.message}</span>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
