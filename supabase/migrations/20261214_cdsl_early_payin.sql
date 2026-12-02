-- A sale through a broker shows in CDSL as an early pay-in debit to the
-- clearing account, dated the business day after the sale; it is costed like a
-- redemption but at the NAV before its date.

alter table public.depository_movements drop constraint if exists depository_movements_kind_check;
alter table public.depository_movements
  add constraint depository_movements_kind_check
  check (kind in ('settlement_credit', 'redemption', 'early_payin', 'other'));

-- As in 20261213, without creating assets: CDSL lists ETFs among mutual
-- funds, so the backend creates a fund only when AMFI files the ISIN under a
-- non-ETF heading.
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

  return jsonb_build_object('import_id', v_import);
end;
$$;

revoke all on function public.commit_cdsl_statement(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.commit_cdsl_statement(uuid, jsonb) to service_role;

-- Read the stored statements again so older purchase and sale formats get their kinds.
update public.broker_email_queue
set status = 'pending', code = null, claimed_at = null, first_attempt_at = null, updated_at = now()
where kind = 'cdsl_cas' and status = 'imported';
