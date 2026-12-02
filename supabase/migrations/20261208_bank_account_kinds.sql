-- Which accounts are credit cards. Keyed by the alias-resolved account, as the
-- Bank Accounts page groups them; an account without a row is a bank account.
create table if not exists public.bank_account_kinds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  bank_name text not null,
  account_last4 text not null,
  kind text not null check (kind in ('bank', 'credit_card')),
  created_at timestamptz not null default now(),
  unique (user_id, bank_name, account_last4)
);

alter table public.bank_account_kinds enable row level security;

drop policy if exists "bank_account_kinds_select_own" on public.bank_account_kinds;
create policy "bank_account_kinds_select_own" on public.bank_account_kinds
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "bank_account_kinds_insert_own" on public.bank_account_kinds;
create policy "bank_account_kinds_insert_own" on public.bank_account_kinds
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "bank_account_kinds_update_own" on public.bank_account_kinds;
create policy "bank_account_kinds_update_own" on public.bank_account_kinds
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "bank_account_kinds_delete_own" on public.bank_account_kinds;
create policy "bank_account_kinds_delete_own" on public.bank_account_kinds
  for delete to authenticated using ((select auth.uid()) = user_id);
