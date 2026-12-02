-- Estimated fund rows from the CDSL statement, derived on read in the app and
-- never stored. Each movement carries its kind (read from the description,
-- which is never stored) and the NAV the estimate is priced at. The NAV lives
-- on the movement, not in asset_prices: asset_month_end_prices takes the
-- latest price in each month, so a mid-month NAV there could stand in for a
-- missing month end.

alter table public.depository_movements
  add column if not exists kind text check (kind in ('settlement_credit', 'redemption', 'other')),
  add column if not exists nav numeric(20, 6),
  add column if not exists nav_date date,
  -- Null until a lookup ran; set even when no NAV qualified, so it is not fetched again.
  add column if not exists nav_checked_at timestamptz;

create index if not exists depository_movements_nav_unchecked
  on public.depository_movements (txn_date) where nav_checked_at is null;

-- As before, plus each movement's kind, and an asset for every demat fund the
-- ledger has not seen yet, keyed as the CAS keys funds so the next CAS
-- attaches to it. Never for equities.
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

  insert into public.depository_movements (user_id, import_id, account_ref, isin, row_ordinal, txn_date, units, closing_units, kind)
  select p_user_id, v_import, m->>'account_ref', m->>'isin', (m->>'row_ordinal')::integer, (m->>'txn_date')::date,
         (m->>'units')::numeric, (m->>'closing_units')::numeric, coalesce(m->>'kind', 'other')
  from jsonb_array_elements(coalesce(p_payload->'movements', '[]'::jsonb)) m;

  insert into public.assets (user_id, asset_class, name, identity_key, isin, currency, price_source)
  select distinct on (h.isin) p_user_id, 'mutual_fund', h.name, 'isin:' || h.isin, h.isin, 'INR', 'amfi'
  from public.depository_holdings h
  where h.import_id = v_import
    and h.security_type = 'mutual_fund'
    and h.account_ref <> 'folios'
    and (h.units > 0 or exists (
      select 1 from public.depository_movements m where m.import_id = v_import and m.isin = h.isin
    ))
  order by h.isin, h.name
  on conflict (user_id, identity_key) do nothing;

  return jsonb_build_object('import_id', v_import);
end;
$$;

revoke all on function public.commit_cdsl_statement(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.commit_cdsl_statement(uuid, jsonb) to service_role;

-- Statements imported before kinds existed are read again by the next pickup;
-- each replaces its own period.
update public.broker_email_queue
set status = 'pending', code = null, claimed_at = null, first_attempt_at = null, updated_at = now()
where kind = 'cdsl_cas' and status = 'imported';
