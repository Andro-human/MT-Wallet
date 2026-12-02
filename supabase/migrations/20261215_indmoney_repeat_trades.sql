-- Two same-day trades of one stock and size share a match key. A later,
-- overlapping INDmoney trades report skipped the second as a copy of the
-- first. Between trades reports the source key alone now decides (the backend
-- gives a re-reported trade its stored key); emailed rows, dividends among
-- them, still skip a resent copy by match key.

create or replace function public.commit_statement_import(p_user_id uuid, p_payload jsonb)
 returns jsonb
 language plpgsql
as $function$
declare
  v_import_id uuid;
  v_kind text := p_payload->>'source_kind';
  v_rank integer := public.investment_source_rank(p_payload->>'source_kind');
  v_total integer;
  v_matched integer;
  v_added integer;
  v_replaced integer;
begin
  -- Serialises every import for this user (manual uploads and Gmail pickup in
  -- any backend instance), so two cannot both see "no match" and both insert.
  perform pg_advisory_xact_lock(hashtextextended('investments:' || p_user_id::text, 0));

  insert into public.statement_imports (user_id, source_kind, account_ref, period_start, period_end)
  values (
    p_user_id,
    v_kind,
    p_payload->>'account_ref',
    (p_payload->>'period_start')::date,
    (p_payload->>'period_end')::date
  )
  returning id into v_import_id;

  insert into public.assets (user_id, asset_class, name, identity_key, isin, amfi_code, ticker, exchange, currency, price_source)
  select p_user_id, a->>'asset_class', a->>'name', a->>'identity_key',
         a->>'isin', a->>'amfi_code', a->>'ticker', a->>'exchange',
         coalesce(a->>'currency', 'INR'), a->>'price_source'
  from jsonb_array_elements(coalesce(p_payload->'assets', '[]'::jsonb)) a
  on conflict (user_id, identity_key) do update
    set isin = coalesce(excluded.isin, public.assets.isin),
        amfi_code = coalesce(excluded.amfi_code, public.assets.amfi_code),
        ticker = coalesce(excluded.ticker, public.assets.ticker),
        exchange = coalesce(excluded.exchange, public.assets.exchange),
        price_source = coalesce(public.assets.price_source, excluded.price_source);

  drop table if exists pg_temp._incoming;
  create temp table _incoming on commit drop as
  select a.id as asset_id,
         coalesce(t->>'account_ref', '') as account_ref,
         (t->>'txn_date')::date as txn_date,
         t->>'txn_type' as txn_type,
         t->>'raw_type' as raw_type,
         t->>'description' as description,
         (t->>'units')::numeric as units,
         (t->>'price')::numeric as price,
         (t->>'amount')::numeric as amount,
         coalesce(t->>'currency', 'INR') as currency,
         (t->>'fx_rate')::numeric as fx_rate,
         (t->>'fx_rate_date')::date as fx_rate_date,
         (t->>'amount_inr')::numeric as amount_inr,
         t->>'source_key' as source_key,
         t->>'match_key' as match_key
  from jsonb_array_elements(coalesce(p_payload->'transactions', '[]'::jsonb)) t
  join public.assets a
    on a.user_id = p_user_id and a.identity_key = t->>'identity_key';

  select count(*) into v_total
  from jsonb_array_elements(coalesce(p_payload->'transactions', '[]'::jsonb));

  -- A higher-ranked source replaces a row another source wrote under a
  -- different key for the same trade.
  update public.asset_transactions t
  set asset_id = i.asset_id, import_id = v_import_id, account_ref = i.account_ref,
      txn_date = i.txn_date, txn_type = i.txn_type, raw_type = i.raw_type,
      description = i.description, units = i.units, price = i.price, amount = i.amount,
      currency = i.currency, fx_rate = i.fx_rate, fx_rate_date = i.fx_rate_date,
      amount_inr = i.amount_inr, source_kind = v_kind, source_key = i.source_key
  from _incoming i
  where t.user_id = p_user_id
    and i.match_key is not null
    and t.match_key = i.match_key
    and t.source_key <> i.source_key
    and public.investment_source_rank(t.source_kind) < v_rank
    and not exists (
      select 1 from public.asset_transactions x
      where x.user_id = p_user_id and x.source_key = i.source_key
    );
  get diagnostics v_matched = row_count;

  -- New rows are inserted; a row with the same key from a lower-ranked source
  -- is replaced; anything another source of equal or better rank already
  -- reported under its own key is skipped. Between trades reports the key decides.
  with written as (
    insert into public.asset_transactions (
      user_id, asset_id, import_id, account_ref, txn_date, txn_type, raw_type, description,
      units, price, amount, currency, fx_rate, fx_rate_date, amount_inr, source_kind, source_key, match_key
    )
    select p_user_id, i.asset_id, v_import_id, i.account_ref, i.txn_date, i.txn_type, i.raw_type,
           i.description, i.units, i.price, i.amount, i.currency, i.fx_rate, i.fx_rate_date,
           i.amount_inr, v_kind, i.source_key, i.match_key
    from _incoming i
    where not exists (
      select 1 from public.asset_transactions m
      where m.user_id = p_user_id
        and i.match_key is not null
        and m.match_key = i.match_key
        and m.source_key <> i.source_key
        and (m.source_kind <> v_kind or v_kind <> 'indmoney_trades')
        and public.investment_source_rank(m.source_kind) >= v_rank
    )
    on conflict (user_id, source_key) do update
      set asset_id = excluded.asset_id, import_id = excluded.import_id,
          account_ref = excluded.account_ref, txn_date = excluded.txn_date,
          txn_type = excluded.txn_type, raw_type = excluded.raw_type,
          description = excluded.description, units = excluded.units, price = excluded.price,
          amount = excluded.amount, currency = excluded.currency, fx_rate = excluded.fx_rate,
          fx_rate_date = excluded.fx_rate_date, amount_inr = excluded.amount_inr,
          source_kind = excluded.source_kind,
          match_key = coalesce(excluded.match_key, public.asset_transactions.match_key)
      where public.investment_source_rank(public.asset_transactions.source_kind)
            < public.investment_source_rank(excluded.source_kind)
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted)
  into v_added, v_replaced
  from written;

  insert into public.asset_unit_observations (
    user_id, asset_id, import_id, account_ref, as_of, period_start, opening_units, units, value, source_kind
  )
  select p_user_id, a.id, v_import_id, coalesce(o->>'account_ref', ''),
         (o->>'as_of')::date, (p_payload->>'period_start')::date,
         (o->>'opening_units')::numeric, (o->>'units')::numeric, (o->>'value')::numeric,
         v_kind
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
  set rows_added = v_added,
      rows_upgraded = v_matched + v_replaced,
      rows_skipped = v_total - v_added - v_matched - v_replaced
  where id = v_import_id;

  return jsonb_build_object(
    'import_id', v_import_id,
    'added', v_added,
    'upgraded', v_matched + v_replaced,
    'skipped', v_total - v_added - v_matched - v_replaced
  );
end;
$function$;
