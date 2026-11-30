-- Imports no longer overwrite a fund's name: the NAV job sets it from AMFI.
create or replace function public.commit_statement_import(p_user_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
as $$
declare
  v_import_id uuid;
  v_total integer;
  v_added integer;
begin
  insert into public.statement_imports (user_id, source_kind, account_ref, period_start, period_end)
  values (
    p_user_id,
    p_payload->>'source_kind',
    p_payload->>'account_ref',
    (p_payload->>'period_start')::date,
    (p_payload->>'period_end')::date
  )
  returning id into v_import_id;

  insert into public.assets (user_id, asset_class, name, identity_key, isin, amfi_code, currency)
  select p_user_id, a->>'asset_class', a->>'name', a->>'identity_key',
         a->>'isin', a->>'amfi_code', coalesce(a->>'currency', 'INR')
  from jsonb_array_elements(coalesce(p_payload->'assets', '[]'::jsonb)) a
  on conflict (user_id, identity_key) do update
    set isin = coalesce(excluded.isin, public.assets.isin),
        amfi_code = coalesce(excluded.amfi_code, public.assets.amfi_code);

  select count(*) into v_total
  from jsonb_array_elements(coalesce(p_payload->'transactions', '[]'::jsonb));

  with inserted as (
    insert into public.asset_transactions (
      user_id, asset_id, import_id, account_ref, txn_date, txn_type, raw_type, description,
      units, price, amount, currency, fx_rate, amount_inr, source_kind, source_key
    )
    select p_user_id, a.id, v_import_id, coalesce(t->>'account_ref', ''),
           (t->>'txn_date')::date, t->>'txn_type', t->>'raw_type', t->>'description',
           (t->>'units')::numeric, (t->>'price')::numeric, (t->>'amount')::numeric,
           coalesce(t->>'currency', 'INR'), (t->>'fx_rate')::numeric, (t->>'amount_inr')::numeric,
           p_payload->>'source_kind', t->>'source_key'
    from jsonb_array_elements(coalesce(p_payload->'transactions', '[]'::jsonb)) t
    join public.assets a
      on a.user_id = p_user_id and a.identity_key = t->>'identity_key'
    on conflict (user_id, source_key) do nothing
    returning 1
  )
  select count(*) into v_added from inserted;

  insert into public.asset_unit_observations (
    user_id, asset_id, import_id, account_ref, as_of, period_start, opening_units, units, value, source_kind
  )
  select p_user_id, a.id, v_import_id, coalesce(o->>'account_ref', ''),
         (o->>'as_of')::date, (p_payload->>'period_start')::date,
         (o->>'opening_units')::numeric, (o->>'units')::numeric, (o->>'value')::numeric,
         p_payload->>'source_kind'
  from jsonb_array_elements(coalesce(p_payload->'observations', '[]'::jsonb)) o
  join public.assets a
    on a.user_id = p_user_id and a.identity_key = o->>'identity_key'
  on conflict (user_id, asset_id, account_ref, as_of, source_kind) do update
    set units = excluded.units,
        value = excluded.value,
        opening_units = excluded.opening_units,
        period_start = excluded.period_start,
        import_id = excluded.import_id;

  update public.statement_imports
  set rows_added = v_added, rows_skipped = v_total - v_added
  where id = v_import_id;

  return jsonb_build_object('import_id', v_import_id, 'added', v_added, 'skipped', v_total - v_added);
end;
$$;

revoke all on function public.commit_statement_import(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.commit_statement_import(uuid, jsonb) to service_role;
