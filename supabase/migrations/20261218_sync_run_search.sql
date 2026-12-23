-- Run before the frontend that uses it is deployed: the Sync History list and
-- the transaction <-> sync log links both call these functions.

-- sync_runs.messages and sync_runs.details are JSON arrays. Searching message
-- text and finding the run that holds one message both have to look inside
-- them, which a PostgREST filter cannot do. Both functions run as the caller,
-- so row level security still applies; the auth.uid() filter is a second lock.

create index if not exists sync_runs_user_started_idx
  on public.sync_runs (user_id, started_at desc);

-- One page of runs plus the total that matched.
--   p_text     split on spaces into words; a run matches when every word
--              appears somewhere in it, case-insensitively: in a message's
--              sender, subject or body, in a result's reason, merchant or
--              category, or in the run's error message. Text wrapped in
--              double quotes is matched as one phrase instead.
--   p_from/to  started_at >= p_from and < p_to
--   p_weekday  0 = Sunday .. 6 = Saturday, read in p_tz
--   p_sort     newest | oldest | longest | messages
--   p_time_from/to  a time-of-day window in p_tz, in minutes after midnight,
--              start included and end excluded; applied only when both are
--              given. An end before the start crosses midnight, and the whole
--              window then counts as the day it starts on: with Monday,
--              1380 to 60 is Monday 11pm to Tuesday 1am. With a window,
--              p_from and p_to are read as whole days in p_tz.
-- Returns { total, runs: [...] }. JSON rather than a typed table, so the
-- function does not break when a column on sync_runs changes type.

-- The version without the time window. Left in place it would make every call
-- that leaves the window out match two functions, and the API rejects those.
drop function if exists public.search_sync_runs(text, timestamptz, timestamptz, integer, text, text, integer, integer);

create or replace function public.search_sync_runs(
  p_text text default null,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_weekday integer default null,
  p_tz text default 'Asia/Kolkata',
  p_sort text default 'newest',
  p_limit integer default 50,
  p_offset integer default 0,
  p_time_from integer default null,
  p_time_to integer default null
)
returns jsonb
language sql
stable
set search_path = public
as $$
  with needle as (
    select
      coalesce(array_agg(lower(w)), '{}') as words,
      coalesce(array_agg('%' || replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_') || '%'), '{}') as pats
    from unnest(
      case
        when btrim(p_text) ~ '^".*"$'
          then array[btrim(substr(btrim(p_text), 2, length(btrim(p_text)) - 2))]
        else regexp_split_to_array(btrim(p_text), '\s+')
      end
    ) w
    where w <> ''
  ),
  clock as (
    select
      coalesce(p_tz, 'Asia/Kolkata') as tz,
      p_time_from is not null and p_time_to is not null as timed,
      make_interval(mins => case when p_time_from is null or p_time_to is null then 0
                                 else ((p_time_from % 1440) + 1440) % 1440 end) as shift,
      case when ((p_time_to % 1440) - (p_time_from % 1440) + 2880) % 1440 = 0 then 1440
           else ((p_time_to % 1440) - (p_time_from % 1440) + 2880) % 1440 end as minutes
  ),
  candidates as (
    select
      r.id, r.started_at, r.completed_at, r.duration_ms, r.status, r.total_messages,
      r.inserted, r.skipped, r.errors, r.error_message, r.source, r.rowid_range, r.created_at,
      -- The arrays are only unpacked for a text search; the plain list never reads them.
      case when cardinality(n.words) = 0 then '[]'::jsonb
           when jsonb_typeof(r.messages::jsonb) = 'array' then r.messages::jsonb
           else '[]'::jsonb end as msgs,
      case when cardinality(n.words) = 0 then '[]'::jsonb
           when jsonb_typeof(r.details::jsonb) = 'array' then r.details::jsonb
           else '[]'::jsonb end as dets,
      n.words, n.pats
    from public.sync_runs r
    cross join needle n
    cross join clock k
    -- The run's clock time moved back by the start of the time window. Inside
    -- the window this lands on the day the window started, which is the day
    -- the date and weekday filters mean. With no window it is the clock time.
    cross join lateral (select (r.started_at at time zone k.tz) - k.shift as shifted) s
    where r.user_id = (select auth.uid())
      and (k.timed or p_from is null or r.started_at >= p_from)
      and (k.timed or p_to is null or r.started_at < p_to)
      -- Compared as dates: where the clocks change at midnight, a day's first
      -- instant is 01:00, and its window would otherwise start a day early.
      and (not k.timed or (
             extract(epoch from s.shifted::time) < k.minutes * 60
             and (p_from is null or s.shifted >= (p_from at time zone k.tz)::date)
             and (p_to is null or s.shifted < (p_to at time zone k.tz)::date)))
      and (p_weekday is null or extract(dow from s.shifted) = p_weekday)
  ),
  matched as (
    select
      c.id, c.started_at, c.completed_at, c.duration_ms, c.status, c.total_messages,
      c.inserted, c.skipped, c.errors, c.error_message, c.source, c.rowid_range, c.created_at,
      hit.sms_id as match_sms_id,
      hit.sender as match_sender,
      hit.snippet as match_snippet
    from candidates c
    -- The message shown under the run: the first that holds every word, else
    -- the first that holds any of them.
    left join lateral (
      select
        m.value->'id' as sms_id,
        m.value->>'sender' as sender,
        btrim(regexp_replace(substr(f.body, greatest(1, p.pos - 40), 160), '\s+', ' ', 'g')) as snippet
      from jsonb_array_elements(c.msgs) with ordinality as m(value, ord)
      cross join lateral (
        select
          coalesce(m.value->>'body', '') as body,
          concat_ws(E'\n', m.value->>'sender', m.value->>'subject', m.value->>'body') as hay
      ) f
      cross join lateral (
        select coalesce(min(nullif(strpos(lower(f.body), w), 0)), 1) as pos
        from unnest(c.words) w
      ) p
      where f.hay ilike any (c.pats)
      order by (f.hay ilike all (c.pats)) desc, m.ord
      limit 1
    ) hit on cardinality(c.words) > 0
    where cardinality(c.words) = 0
       or concat_ws(
            E'\n',
            c.error_message,
            (select string_agg(concat_ws(E'\n', m.value->>'sender', m.value->>'subject', m.value->>'body'), E'\n')
               from jsonb_array_elements(c.msgs) m),
            (select string_agg(concat_ws(E'\n', d.value->>'reason', d.value->'transaction'->>'merchant', d.value->'transaction'->>'category'), E'\n')
               from jsonb_array_elements(c.dets) d)
          ) ilike all (c.pats)
  ),
  ranked as (
    select
      m.*,
      row_number() over (
        order by
          case when p_sort = 'oldest' then m.started_at end asc,
          case when p_sort = 'longest' then m.duration_ms end desc nulls last,
          case when p_sort = 'messages' then m.total_messages end desc nulls last,
          m.started_at desc,
          m.id
      ) as rn
    from matched m
  )
  select jsonb_build_object(
    'total', (select count(*) from ranked),
    'runs', coalesce((
      select jsonb_agg(to_jsonb(k) - 'rn' order by k.rn)
      from ranked k
      where k.rn > greatest(coalesce(p_offset, 0), 0)
        and k.rn <= greatest(coalesce(p_offset, 0), 0) + least(greatest(coalesce(p_limit, 50), 1), 200)
    ), '[]'::jsonb)
  );
$$;

-- The run that holds one message, by the id the transaction keeps as sms_id.
-- A message can be sent more than once; the run that inserted it wins, then
-- the earliest.
create or replace function public.sync_run_for_message(p_sms_id bigint)
returns uuid
language sql
stable
set search_path = public
as $$
  select r.id
  from public.sync_runs r
  where r.user_id = (select auth.uid())
    and (
      r.details::jsonb @> jsonb_build_array(jsonb_build_object('sms_id', p_sms_id))
      or r.messages::jsonb @> jsonb_build_array(jsonb_build_object('id', p_sms_id))
    )
  order by
    (r.details::jsonb @> jsonb_build_array(jsonb_build_object('sms_id', p_sms_id, 'status', 'inserted'))) desc,
    r.started_at asc
  limit 1;
$$;

revoke execute on function public.search_sync_runs(text, timestamptz, timestamptz, integer, text, text, integer, integer, integer, integer) from public, anon;
grant execute on function public.search_sync_runs(text, timestamptz, timestamptz, integer, text, text, integer, integer, integer, integer) to authenticated;
revoke execute on function public.sync_run_for_message(bigint) from public, anon;
grant execute on function public.sync_run_for_message(bigint) to authenticated;
