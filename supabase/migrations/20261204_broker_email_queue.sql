-- Broker emails picked up from Gmail (PLAN-investments.md, phase 2 step 7).
-- One row per email under the investments label. Rows are never deleted:
-- every email ends imported, skipped, waiting (for the owner or a parser) or
-- failed, with a code. The payload holds parsed figures only, never the
-- email body, attachment or PAN.

create table if not exists public.broker_email_queue (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  gmail_message_id text not null,
  message_id_hash text,
  internal_date timestamptz not null,
  kind text,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'imported', 'skipped', 'waiting', 'failed')),
  code text,
  attempts integer not null default 0,
  first_attempt_at timestamptz,
  claimed_at timestamptz,
  import_id uuid references public.statement_imports(id) on delete set null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, gmail_message_id)
);

-- A resent copy of an email gets a new Gmail id but keeps its Message-ID.
create unique index if not exists broker_email_queue_message_id
  on public.broker_email_queue (user_id, message_id_hash)
  where message_id_hash is not null;

create index if not exists broker_email_queue_status
  on public.broker_email_queue (user_id, status, internal_date);

alter table public.broker_email_queue enable row level security;

drop policy if exists "broker_email_queue_select_own" on public.broker_email_queue;
create policy "broker_email_queue_select_own" on public.broker_email_queue
  for select to authenticated using (user_id = auth.uid());

-- Claims the oldest pending email for one worker. Rows stuck in processing for
-- 15 minutes (a crashed run) are returned to pending first. A pending row
-- claimed in the last 10 minutes failed transiently and waits for a later
-- tick. SKIP LOCKED keeps two backend instances from claiming the same row.
create or replace function public.claim_broker_email(p_user_id uuid)
returns setof public.broker_email_queue
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.broker_email_queue
  set status = 'pending', claimed_at = null, updated_at = now()
  where user_id = p_user_id and status = 'processing' and claimed_at < now() - interval '15 minutes';

  return query
  update public.broker_email_queue q
  set status = 'processing', claimed_at = now(), attempts = q.attempts + 1,
      first_attempt_at = coalesce(q.first_attempt_at, now()), updated_at = now()
  where q.id = (
    select id from public.broker_email_queue
    where user_id = p_user_id and status = 'pending'
      and (claimed_at is null or claimed_at < now() - interval '10 minutes')
    order by internal_date
    limit 1
    for update skip locked
  )
  returning q.*;
end;
$$;

revoke all on function public.claim_broker_email(uuid) from public, anon, authenticated;
grant execute on function public.claim_broker_email(uuid) to service_role;
