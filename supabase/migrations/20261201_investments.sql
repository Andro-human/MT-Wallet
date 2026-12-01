-- Investments: assets, their exact transaction ledger, statement closing
-- balances, daily prices, and the atomic import function.
--
-- Sign convention for asset_transactions, same as a CAS prints it:
--   units  > 0 units acquired, < 0 units given up
--   amount > 0 money put into the asset, < 0 money returned to the owner
-- A CAS purchase amount excludes stamp duty (the duty is its own 'tax' row);
-- a CAS redemption amount is already net of STT and TDS.

create table if not exists public.assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  asset_class text not null
    check (asset_class in ('mutual_fund', 'in_stock', 'us_stock', 'fd', 'epf', 'crypto', 'bank')),
  name text not null,
  -- Plain (non-partial) unique key so ON CONFLICT can target it. Values look
  -- like 'isin:INF000A01011', 'ticker:NVDA', 'manual:<uuid>'.
  identity_key text not null,
  isin text,
  amfi_code text,
  ticker text,
  exchange text,
  currency text not null default 'INR',
  terms jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, identity_key)
);

create table if not exists public.statement_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_kind text not null,
  account_ref text,
  period_start date,
  period_end date not null,
  rows_added integer not null default 0,
  rows_skipped integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.asset_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  asset_id uuid not null references public.assets(id) on delete cascade,
  import_id uuid references public.statement_imports(id) on delete set null,
  account_ref text not null default '',
  txn_date date not null,
  txn_type text not null
    check (txn_type in ('buy', 'sell', 'switch_in', 'switch_out', 'dividend_payout',
                        'dividend_reinvest', 'tax', 'reversal', 'contribution', 'interest', 'fee')),
  raw_type text,
  description text,
  units numeric(24,8),
  price numeric(20,6),
  amount numeric(14,2),
  currency text not null default 'INR',
  fx_rate numeric(14,6),
  amount_inr numeric(14,2),
  source_kind text not null,
  -- Built only from values printed on the statement plus an ordinal among
  -- identical rows, so re-importing never duplicates and a parser upgrade
  -- cannot change it.
  source_key text not null,
  created_at timestamptz not null default now(),
  unique (user_id, source_key)
);

create index if not exists asset_transactions_user_asset_date_idx
  on public.asset_transactions (user_id, asset_id, txn_date);

create table if not exists public.asset_unit_observations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  asset_id uuid not null references public.assets(id) on delete cascade,
  import_id uuid references public.statement_imports(id) on delete set null,
  account_ref text not null default '',
  as_of date not null,
  period_start date,
  opening_units numeric(24,8),
  units numeric(24,8),
  value numeric(14,2),
  source_kind text not null,
  created_at timestamptz not null default now(),
  unique (user_id, asset_id, account_ref, as_of, source_kind)
);

create table if not exists public.asset_prices (
  asset_id uuid not null references public.assets(id) on delete cascade,
  price_date date not null,
  price numeric(20,6) not null,
  currency text not null default 'INR',
  source text not null,
  fetched_at timestamptz not null default now(),
  primary key (asset_id, price_date)
);

create table if not exists public.price_source_status (
  source text primary key,
  last_success_at timestamptz,
  last_error_at timestamptz,
  last_error text
);

-- Statement-derived tables are read-only to the owner. All writes go through
-- the backend's service role, so the browser can never submit parsed rows.
alter table public.assets enable row level security;
alter table public.statement_imports enable row level security;
alter table public.asset_transactions enable row level security;
alter table public.asset_unit_observations enable row level security;
alter table public.asset_prices enable row level security;
alter table public.price_source_status enable row level security;

create policy "Users read their own assets"
  on public.assets for select using (auth.uid() = user_id);
create policy "Users read their own statement_imports"
  on public.statement_imports for select using (auth.uid() = user_id);
create policy "Users read their own asset_transactions"
  on public.asset_transactions for select using (auth.uid() = user_id);
create policy "Users read their own asset_unit_observations"
  on public.asset_unit_observations for select using (auth.uid() = user_id);
create policy "Users read prices of their own assets"
  on public.asset_prices for select
  using (exists (select 1 from public.assets a where a.id = asset_id and a.user_id = auth.uid()));
create policy "Signed-in users read price source status"
  on public.price_source_status for select to authenticated using (true);

-- One row per asset: its most recent price. The client reads this instead of
-- asset_prices, whose history outgrows the 1000-row select cap.
create or replace view public.asset_latest_prices
with (security_invoker = true) as
select distinct on (asset_id) asset_id, price_date, price, currency, source
from public.asset_prices
order by asset_id, price_date desc;

-- Writes one confirmed statement in a single transaction: either every asset,
-- transaction and observation lands, or none does.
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
    set name = excluded.name,
        isin = coalesce(excluded.isin, public.assets.isin),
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
