-- Phase 5 market data, written by the backend's service role.

-- Each scheme's trailing CAGRs and its rank among its category peers.
-- Peer rows (direct growth plans) are market data any signed-in user may read.
-- A row for a held Regular or IDCW plan is not a peer; only its holders may read
-- it, so the table never shows which funds other users hold.
create table if not exists public.fund_scheme_returns (
  amfi_code text not null,
  as_of date not null,
  scheme_name text not null,
  category text not null,
  peer_key text not null,
  peer_member boolean not null,
  -- For a non-member: the direct growth plan of the same scheme, which is ranked in its place.
  direct_code text,
  nav_date date not null,
  cagr_1y numeric,
  cagr_3y numeric,
  cagr_5y numeric,
  -- Share of the other peers this scheme beat over the period, 0 to 1. Members only.
  pct_1y numeric,
  pct_3y numeric,
  pct_5y numeric,
  primary key (amfi_code, as_of)
);
create index if not exists fund_scheme_returns_peer_key on public.fund_scheme_returns (peer_key, as_of);

alter table public.fund_scheme_returns enable row level security;
drop policy if exists "fund_scheme_returns_read" on public.fund_scheme_returns;
create policy "fund_scheme_returns_read" on public.fund_scheme_returns
  for select to authenticated using (
    peer_member
    or exists (
      select 1 from public.assets a
      where a.amfi_code = fund_scheme_returns.amfi_code and a.user_id = (select auth.uid())
    )
  );

-- Each peer group's spread per period.
create table if not exists public.fund_peer_groups (
  peer_key text not null,
  as_of date not null,
  category text not null,
  label text not null,
  passive boolean not null,
  period text not null check (period in ('1Y', '3Y', '5Y')),
  peer_count integer not null,
  median numeric,
  q1 numeric,
  q3 numeric,
  primary key (peer_key, as_of, period)
);

alter table public.fund_peer_groups enable row level security;
drop policy if exists "fund_peer_groups_read" on public.fund_peer_groups;
create policy "fund_peer_groups_read" on public.fund_peer_groups
  for select to authenticated using (true);

-- Daily closes of the indices the vs Benchmark chart compares against.
create table if not exists public.benchmark_prices (
  benchmark text not null,
  price_date date not null,
  price numeric not null check (price > 0),
  currency text not null,
  primary key (benchmark, price_date)
);

alter table public.benchmark_prices enable row level security;
drop policy if exists "benchmark_prices_read" on public.benchmark_prices;
create policy "benchmark_prices_read" on public.benchmark_prices
  for select to authenticated using (true);
