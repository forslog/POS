-- Correct nullable-variant stock uniqueness and reject ambiguous duplicate cart lines.
-- No existing rows are modified; preflight confirmed there are no duplicate NULL-variant balances.

create unique index if not exists stock_balances_org_wh_product_variant_nnd_uq
on public.stock_balances (organization_id, warehouse_id, product_id, variant_id)
nulls not distinct;

alter function public.pos_finalize_sale(jsonb) rename to pos_finalize_sale_v1_internal;
revoke all on function public.pos_finalize_sale_v1_internal(jsonb) from public, anon, authenticated;

create or replace function public.pos_finalize_sale(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_duplicate boolean;
begin
  if jsonb_typeof(p_request->'items') <> 'array' then
    raise exception 'sale_items_must_be_array' using errcode = '22023';
  end if;

  select exists (
    select 1
    from jsonb_array_elements(p_request->'items') item
    group by item->>'product_id'
    having count(*) > 1
  ) into v_duplicate;

  if v_duplicate then
    raise exception 'duplicate_product_lines_not_allowed' using errcode = '22023';
  end if;

  return public.pos_finalize_sale_v1_internal(p_request);
end;
$$;

revoke all on function public.pos_finalize_sale(jsonb) from public, anon;
grant execute on function public.pos_finalize_sale(jsonb) to authenticated;
