-- Run before the backend that uses it is deployed: without bump_api_calls
-- Alpha Vantage makes no calls, and without nav_attempted_at the CDSL NAV
-- lookup fails.

-- Alpha Vantage's free tier allows 25 calls a UTC day. The backend counts
-- each call here before sending it, so both instances, restarts and refused
-- calls share one count.
create table if not exists public.api_call_counts (
  api text not null,
  day date not null,
  calls integer not null default 0,
  primary key (api, day)
);
alter table public.api_call_counts enable row level security;
revoke all on public.api_call_counts from anon, authenticated;

create or replace function public.bump_api_calls(p_api text, p_day date)
returns integer
language sql
security definer
set search_path = public
as $$
  insert into public.api_call_counts (api, day, calls) values (p_api, p_day, 1)
  on conflict (api, day) do update set calls = public.api_call_counts.calls + 1
  returning calls;
$$;
revoke execute on function public.bump_api_calls(text, date) from public, anon, authenticated;
grant execute on function public.bump_api_calls(text, date) to service_role;

-- A NAV lookup that failed, or found the NAV not yet published, is retried
-- only after six hours.
alter table public.depository_movements add column if not exists nav_attempted_at timestamptz;

-- The app reads only the broker mail row, and only for the account whose
-- Gmail is watched. Leases, price sources and the password diagnostic stay
-- backend-only.
drop policy if exists "Signed-in users read price source status" on public.price_source_status;
drop policy if exists "The Gmail owner reads the broker mail status" on public.price_source_status;
create policy "The Gmail owner reads the broker mail status" on public.price_source_status
  for select to authenticated
  using (
    source = 'gmail-broker'
    and exists (
      select 1 from public.profiles p
      where p.user_id = (select auth.uid()) and p.gmail_last_history_id is not null
    )
  );
