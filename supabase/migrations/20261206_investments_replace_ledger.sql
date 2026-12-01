-- A statement that is the whole record of its assets over a span (the EPF
-- passbook) replaces what is stored in that span: rows of the same assets and
-- source, dated from replace_from to period_end, that the file no longer has
-- are removed in the same transaction as the commit. EPFO revises interest and
-- corrects contributions after the fact, and their keys include the amount.

create or replace function public.commit_statement_import_replacing(p_user_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
as $$
declare
  v_removed integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('investments:' || p_user_id::text, 0));

  delete from public.asset_transactions t
  using public.assets a
  where t.user_id = p_user_id
    and a.id = t.asset_id
    and a.user_id = p_user_id
    and a.identity_key in (
      select x->>'identity_key' from jsonb_array_elements(coalesce(p_payload->'assets', '[]'::jsonb)) x
    )
    and t.source_kind = p_payload->>'source_kind'
    and t.txn_date between (p_payload->>'replace_from')::date and (p_payload->>'period_end')::date
    and not exists (
      select 1 from jsonb_array_elements(coalesce(p_payload->'transactions', '[]'::jsonb)) x
      where x->>'source_key' = t.source_key
    );
  get diagnostics v_removed = row_count;

  return public.commit_statement_import(p_user_id, p_payload) || jsonb_build_object('removed', v_removed);
end;
$$;

revoke all on function public.commit_statement_import_replacing(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.commit_statement_import_replacing(uuid, jsonb) to service_role;
