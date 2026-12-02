-- CDSL's monthly consolidated statement, kept beside the ledger as a units
-- cross-check. It lists units held and moved but no amounts, so it never
-- writes asset_transactions or asset_unit_observations. Rows are keyed by
-- ISIN, not asset, so a fund bought after the last detailed CAS still shows.
-- account_ref is a keyed hash of the demat account number, never the number.

create table if not exists public.depository_holdings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  import_id uuid not null references public.statement_imports(id) on delete cascade,
  period_end date not null,
  account_ref text not null,
  isin text not null,
  name text not null,
  security_type text not null check (security_type in ('mutual_fund', 'equity')),
  units numeric(24, 8) not null
);
create index if not exists depository_holdings_user_period on public.depository_holdings (user_id, period_end);

create table if not exists public.depository_movements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  import_id uuid not null references public.statement_imports(id) on delete cascade,
  account_ref text not null,
  isin text not null,
  row_ordinal integer not null,
  txn_date date not null,
  -- Credits positive, debits negative.
  units numeric(24, 8) not null,
  closing_units numeric(24, 8) not null
);
create index if not exists depository_movements_user_isin on public.depository_movements (user_id, isin, txn_date);

alter table public.depository_holdings enable row level security;
alter table public.depository_movements enable row level security;
drop policy if exists "Users read their own depository_holdings" on public.depository_holdings;
create policy "Users read their own depository_holdings"
  on public.depository_holdings for select using ((select auth.uid()) = user_id);
drop policy if exists "Users read their own depository_movements" on public.depository_movements;
create policy "Users read their own depository_movements"
  on public.depository_movements for select using ((select auth.uid()) = user_id);

-- Replaces an earlier copy of the same period: a re-sent statement, or an
-- upload racing the Gmail pickup, leaves exactly one.
create or replace function public.commit_cdsl_statement(p_user_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
as $$
declare
  v_import uuid;
  v_start date := (p_payload->>'period_start')::date;
  v_end date := (p_payload->>'period_end')::date;
begin
  perform pg_advisory_xact_lock(hashtextextended('cdsl:' || p_user_id::text || ':' || v_end::text, 0));

  delete from public.statement_imports
  where user_id = p_user_id and source_kind = 'cdsl_cas' and period_start = v_start and period_end = v_end;

  insert into public.statement_imports (user_id, source_kind, period_start, period_end, rows_added, rows_skipped)
  values (p_user_id, 'cdsl_cas', v_start, v_end, jsonb_array_length(coalesce(p_payload->'movements', '[]'::jsonb)), 0)
  returning id into v_import;

  insert into public.depository_holdings (user_id, import_id, period_end, account_ref, isin, name, security_type, units)
  select p_user_id, v_import, v_end, h->>'account_ref', h->>'isin', h->>'name', h->>'security_type', (h->>'units')::numeric
  from jsonb_array_elements(coalesce(p_payload->'holdings', '[]'::jsonb)) h;

  insert into public.depository_movements (user_id, import_id, account_ref, isin, row_ordinal, txn_date, units, closing_units)
  select p_user_id, v_import, m->>'account_ref', m->>'isin', (m->>'row_ordinal')::integer, (m->>'txn_date')::date,
         (m->>'units')::numeric, (m->>'closing_units')::numeric
  from jsonb_array_elements(coalesce(p_payload->'movements', '[]'::jsonb)) m;

  return jsonb_build_object('import_id', v_import);
end;
$$;

revoke all on function public.commit_cdsl_statement(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.commit_cdsl_statement(uuid, jsonb) to service_role;

-- Statement emails labelled before their senders were known were skipped;
-- they are read again by the next pickup.
update public.broker_email_queue
set status = 'pending', code = null, claimed_at = null, first_attempt_at = null, updated_at = now()
where status = 'skipped' and code = 'unknown_sender';
