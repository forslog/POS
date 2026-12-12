-- Prevent replaying a completed draft through a different staff identity or register scope.
create or replace function public.pos_finalize_sale(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $function$
declare
  v_duplicate boolean;
  v_uid text := auth.uid()::text;
  v_draft_id uuid := nullif(p_request->>'draft_id','')::uuid;
  v_expected_version integer := nullif(p_request->>'draft_version','')::integer;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_result jsonb;
  v_draft public.pos_cart_drafts%rowtype;
  v_draft_items jsonb;
  v_sale_items jsonb;
  v_sale_id uuid;
begin
  if jsonb_typeof(p_request->'items') <> 'array' then
    raise exception 'sale_items_must_be_array' using errcode='22023';
  end if;
  select exists (
    select 1 from jsonb_array_elements(p_request->'items') item
    group by item->>'product_id' having count(*) > 1
  ) into v_duplicate;
  if v_duplicate then raise exception 'duplicate_product_lines_not_allowed' using errcode='22023'; end if;

  v_result := public.pos_finalize_sale_v1_internal(p_request);
  if v_draft_id is null then return v_result; end if;
  if v_uid is null or v_expected_version is null then
    raise exception 'cart_draft_version_required' using errcode='22023';
  end if;

  select * into v_draft from public.pos_cart_drafts d
  where d.organization_id=v_org and d.id=v_draft_id for update;
  if not found then raise exception 'cart_draft_not_found' using errcode='P0002'; end if;

  if v_draft.created_by<>v_uid
     or v_draft.store_id is distinct from nullif(p_request->>'store_id','')::uuid
     or v_draft.register_id is distinct from nullif(p_request->>'register_id','')::uuid
     or v_draft.register_session_id is distinct from nullif(p_request->>'register_session_id','')::uuid then
    raise exception 'cart_draft_checkout_scope_denied' using errcode='42501';
  end if;

  v_sale_id := nullif(v_result->>'sale_id','')::uuid;
  if v_draft.status='completed' and v_draft.sale_id=v_sale_id then
    return v_result || jsonb_build_object('draft_id',v_draft.id,'draft_version',v_draft.version);
  end if;
  if v_draft.status<>'open' or v_draft.version<>v_expected_version then
    raise exception 'cart_draft_checkout_version_conflict' using errcode='40001';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'product_id',x->>'product_id','quantity',(x->>'quantity')::numeric
  ) order by x->>'product_id'),'[]'::jsonb)
  into v_draft_items from jsonb_array_elements(v_draft.items) x;
  select coalesce(jsonb_agg(jsonb_build_object(
    'product_id',x->>'product_id','quantity',(x->>'quantity')::numeric
  ) order by x->>'product_id'),'[]'::jsonb)
  into v_sale_items from jsonb_array_elements(p_request->'items') x;

  if v_draft_items is distinct from v_sale_items
     or v_draft.discount_minor<>coalesce((p_request->>'discount_minor')::bigint,0)
     or v_draft.payment_method<>coalesce(p_request->>'payment_method','')
     or v_draft.amount_tendered_minor<>coalesce((p_request->>'amount_tendered_minor')::bigint,0)
     or v_draft.customer_name<>left(coalesce(p_request->>'customer_name',''),200) then
    raise exception 'cart_draft_checkout_payload_mismatch' using errcode='22023';
  end if;

  if exists (
    select 1 from public.pos_cart_drafts other
    where other.organization_id=v_org and other.sale_id=v_sale_id and other.id<>v_draft_id
  ) then
    raise exception 'sale_already_linked_to_another_cart_draft' using errcode='23505';
  end if;

  update public.pos_cart_drafts
  set status='completed',sale_id=v_sale_id,version=version+1,updated_at=now()
  where organization_id=v_org and id=v_draft_id;
  return v_result || jsonb_build_object('draft_id',v_draft_id,'draft_version',v_expected_version+1);
end;
$function$;

revoke all on function public.pos_finalize_sale(jsonb) from public, anon;
grant execute on function public.pos_finalize_sale(jsonb) to authenticated;
