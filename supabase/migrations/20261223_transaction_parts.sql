create table if not exists public.transaction_parts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  position smallint not null check (position >= 0),
  label text not null check (char_length(btrim(label)) between 1 and 80),
  category_id uuid references public.categories(id) on delete set null,
  amount numeric(12,2) not null check (amount > 0),
  amount_entered boolean not null default false,
  created_at timestamptz not null default now(),
  unique (transaction_id, position)
);

create index if not exists transaction_parts_user_idx on public.transaction_parts (user_id);
create index if not exists transaction_parts_category_idx on public.transaction_parts (category_id);

alter table public.transaction_parts enable row level security;

drop policy if exists "Users can view their own transaction parts" on public.transaction_parts;
create policy "Users can view their own transaction parts"
  on public.transaction_parts for select
  using ((select auth.uid()) = user_id);

revoke all on public.transaction_parts from anon, authenticated;
grant select on public.transaction_parts to authenticated;

create or replace function public.set_transaction_parts(p_transaction_id uuid, p_parts jsonb)
returns setof public.transaction_parts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_amount numeric;
  v_direction text;
  v_count integer;
  v_sum numeric := 0;
  v_elem jsonb;
  v_ord bigint;
  v_label text;
  v_part_amount numeric;
  v_category uuid;
  v_dominant uuid;
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;

  select t.amount, t.direction into v_amount, v_direction
  from public.transactions t
  where t.id = p_transaction_id and t.user_id = v_uid
  for update;
  if not found then
    raise exception 'Transaction not found' using errcode = 'P0002';
  end if;

  if p_parts is null or jsonb_typeof(p_parts) <> 'array' then
    raise exception 'Parts must be a list' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_parts);

  delete from public.transaction_parts where transaction_id = p_transaction_id;
  if v_count = 0 then
    return;
  end if;

  if v_direction is distinct from 'debit' then
    raise exception 'Only an expense can be split' using errcode = '22023';
  end if;
  if v_count < 2 then
    raise exception 'A split needs at least two parts' using errcode = '22023';
  end if;
  if v_count > 20 then
    raise exception 'A split can have at most 20 parts' using errcode = '22023';
  end if;

  for v_elem, v_ord in
    select e.elem, e.ord from jsonb_array_elements(p_parts) with ordinality as e(elem, ord) order by e.ord
  loop
    if jsonb_typeof(v_elem) <> 'object' then
      raise exception 'Part % is not an object', v_ord using errcode = '22023';
    end if;

    v_label := btrim(coalesce(v_elem->>'label', ''));
    if v_label = '' or char_length(v_label) > 80 then
      raise exception 'Part % needs a label of 1 to 80 characters', v_ord using errcode = '22023';
    end if;

    v_part_amount := (v_elem->>'amount')::numeric;
    if v_part_amount is null or v_part_amount <= 0 or v_part_amount <> round(v_part_amount, 2) then
      raise exception 'Part % needs an amount above 0 with at most 2 decimals', v_ord using errcode = '22023';
    end if;

    v_category := nullif(v_elem->>'category_id', '')::uuid;
    if v_category is not null and not exists (
      select 1 from public.categories c
      where c.id = v_category and (c.is_system or c.user_id = v_uid)
    ) then
      raise exception 'Part % has an unknown category', v_ord using errcode = '22023';
    end if;

    insert into public.transaction_parts (user_id, transaction_id, position, label, category_id, amount, amount_entered)
    values (
      v_uid, p_transaction_id, (v_ord - 1)::smallint, v_label, v_category, v_part_amount,
      coalesce((v_elem->>'amount_entered')::boolean, false)
    );
    v_sum := v_sum + v_part_amount;
  end loop;

  if v_sum <> v_amount then
    raise exception 'Parts add up to % but the transaction is %', v_sum, v_amount using errcode = '22023';
  end if;

  select p.category_id into v_dominant
  from public.transaction_parts p
  where p.transaction_id = p_transaction_id
  group by p.category_id
  order by sum(p.amount) desc, min(p.position)
  limit 1;

  update public.transactions t
  set category_id = v_dominant
  where t.id = p_transaction_id and t.category_id is distinct from v_dominant;

  return query
    select p.* from public.transaction_parts p
    where p.transaction_id = p_transaction_id
    order by p.position;
end;
$$;

revoke all on function public.set_transaction_parts(uuid, jsonb) from public, anon;
grant execute on function public.set_transaction_parts(uuid, jsonb) to authenticated;
