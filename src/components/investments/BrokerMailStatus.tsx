import { useState } from 'react';
import { format, formatDistanceToNowStrict } from 'date-fns';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useBrokerMail, usePickBrokerMailStock, type BrokerMailRow } from '@/hooks/useBrokerMail';

interface Props {
  usStocks: { identityKey: string; label: string }[];
}

const day = (iso: string) => format(new Date(iso), 'd MMM yyyy');

function describe(row: BrokerMailRow): string {
  const what =
    row.kind === 'groww_contract_note'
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

function Pick({ row, usStocks }: { row: BrokerMailRow; usStocks: Props['usStocks'] }) {
  const [choice, setChoice] = useState('');
  const pick = usePickBrokerMailStock();
  return (
    <div className="mt-1.5 flex items-center gap-2">
      <Select value={choice} onValueChange={setChoice} disabled={pick.isPending}>
        <SelectTrigger className="h-8 w-48 text-xs">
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
export function BrokerMailStatus({ usStocks }: Props) {
  const { data } = useBrokerMail();
  if (!data || (!data.lastSweep && !data.sweepError && data.attention.length === 0)) return null;

  return (
    <section className="mt-10">
      <h2 className="text-2xs font-mono uppercase tracking-widest text-muted-foreground border-b border-border/60 pb-1.5">
        Broker emails
      </h2>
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
        {data.pendingCount > 0 && <> · {data.pendingCount} in progress</>}
      </p>
      {data.attention.length > 0 && (
        <ul className="mt-3 space-y-2.5 border-l-2 border-warning pl-3">
          {data.attention.map((row) => (
            <li key={row.id} className="text-sm text-muted-foreground leading-relaxed">
              {describe(row)}
              {row.code === 'unknown_security' && usStocks.length > 0 && <Pick row={row} usStocks={usStocks} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
