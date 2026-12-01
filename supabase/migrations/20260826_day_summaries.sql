-- One line per day describing where that day's money went.
--
-- Written by the nightly routine. Hand-written rows carry model = 'manual' so a
-- later run can tell them apart (same convention as manual txn_enrichment edits).
--
-- DISPLAY-ONLY. Nothing here feeds a total. Every number in a summary is
-- derived from transactions that COUNT: not a confirmed duplicate, marked
-- is_expense / is_income, and still positive after refund links are netted
-- off. That is the same rule classifyTransaction() applies in the client, so a
-- summary can never disagree with the day total rendered beside it.

create table if not exists public.day_summaries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  summary text not null,
  model text not null default 'manual',
  generated_at timestamptz not null default now(),
  -- one summary per day, so the nightly job can upsert on conflict
  unique (user_id, day)
);

create index if not exists day_summaries_user_day_idx
  on public.day_summaries (user_id, day desc);

alter table public.day_summaries enable row level security;

create policy "Users manage their own day_summaries"
  on public.day_summaries
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
