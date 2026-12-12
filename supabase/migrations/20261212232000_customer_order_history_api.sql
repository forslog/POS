-- Customer-only order history. No tracking token hash or staff-only fields are exposed.
create or replace function public.pos_list_my_web_orders()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id,
    'order_number', o.order_number,
    'status', o.status,
    'delivery_status', o.delivery_status,
    'payment_status', o.payment_status,
    'currency', o.currency,
    'subtotal_minor', o.subtotal_minor,
    'shipping_minor', o.shipping_minor,
    'discount_minor', o.discount_minor,
    'tax_minor', o.tax_minor,
    'total_minor', o.total_minor,
    'created_at', o.created_at,
    'shipping_snapshot', o.shipping_snapshot,
    'address_snapshot', o.address_snapshot,
    'lines', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'name', l.name_snapshot,
        'sku', l.sku_snapshot,
        'quantity', l.quantity,
        'unit_price_minor', l.unit_price_minor,
        'tax_minor', l.tax_minor,
        'line_total_minor', l.line_total_minor
      ) order by l.created_at), '[]'::jsonb)
      from public.web_order_lines l
      where l.organization_id = o.organization_id and l.order_id = o.id
    )
  ) order by o.created_at desc), '[]'::jsonb)
  into v_result
  from public.web_orders o
  where o.customer_uid = v_uid;

  return v_result;
end;
$$;

revoke all on function public.pos_list_my_web_orders() from public, anon, authenticated;
grant execute on function public.pos_list_my_web_orders() to authenticated;
