create table if not exists public.web_order_tracking_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  order_id uuid not null,
  event_type text not null,
  order_status text not null,
  delivery_status text not null,
  description text not null,
  location_label text,
  actor_uid text,
  is_customer_visible boolean not null default true,
  occurred_at timestamptz not null default now(),
  constraint web_order_tracking_events_order_fk
    foreign key (organization_id, order_id)
    references public.web_orders (organization_id, id) on delete restrict,
  constraint web_order_tracking_events_type_check
    check (event_type in ('order_placed','order_status_changed','delivery_status_changed'))
);

create index if not exists web_order_tracking_events_order_time_idx
  on public.web_order_tracking_events (organization_id, order_id, occurred_at desc);

alter table public.web_order_tracking_events enable row level security;

drop policy if exists web_order_tracking_events_staff_read on public.web_order_tracking_events;
create policy web_order_tracking_events_staff_read
  on public.web_order_tracking_events for select to authenticated
  using (private.has_org_role(organization_id, null));

revoke all on public.web_order_tracking_events from public, anon, authenticated;
grant select on public.web_order_tracking_events to authenticated;

create or replace function private.capture_web_order_tracking_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.web_order_tracking_events (
      organization_id, order_id, event_type, order_status, delivery_status,
      description, actor_uid, is_customer_visible, occurred_at
    ) values (
      new.organization_id, new.id, 'order_placed', new.status, new.delivery_status,
      'Commande reçue', auth.uid()::text, true, coalesce(new.created_at, now())
    );
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.web_order_tracking_events (
      organization_id, order_id, event_type, order_status, delivery_status,
      description, actor_uid, is_customer_visible
    ) values (
      new.organization_id, new.id, 'order_status_changed', new.status, new.delivery_status,
      case new.status
        when 'accepted' then 'Commande acceptée'
        when 'preparing' then 'Commande en préparation'
        when 'ready_for_dispatch' then 'Commande prête pour expédition'
        when 'completed' then 'Commande terminée'
        when 'cancelled' then 'Commande annulée'
        when 'rejected' then 'Commande refusée'
        else 'Statut de commande mis à jour'
      end,
      auth.uid()::text, true
    );
  end if;

  if new.delivery_status is distinct from old.delivery_status then
    insert into public.web_order_tracking_events (
      organization_id, order_id, event_type, order_status, delivery_status,
      description, actor_uid, is_customer_visible
    ) values (
      new.organization_id, new.id, 'delivery_status_changed', new.status, new.delivery_status,
      case new.delivery_status
        when 'scheduled' then 'Livraison planifiée'
        when 'assigned' then 'Livreur affecté'
        when 'picked_up' then 'Colis pris en charge'
        when 'in_transit' then 'Colis en transit'
        when 'out_for_delivery' then 'Colis en cours de livraison'
        when 'delivered' then 'Colis livré'
        when 'delivery_failed' then 'Tentative de livraison échouée'
        when 'returned_to_store' then 'Colis retourné au magasin'
        when 'return_in_progress' then 'Retour en cours'
        else 'Statut de livraison mis à jour'
      end,
      auth.uid()::text, true
    );
  end if;
  return new;
end;
$$;

drop trigger if exists web_orders_tracking_event_insert on public.web_orders;
create trigger web_orders_tracking_event_insert
  after insert on public.web_orders
  for each row execute function private.capture_web_order_tracking_event();

drop trigger if exists web_orders_tracking_event_update on public.web_orders;
create trigger web_orders_tracking_event_update
  after update of status, delivery_status on public.web_orders
  for each row execute function private.capture_web_order_tracking_event();

revoke all on function private.capture_web_order_tracking_event() from public, anon, authenticated;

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
    ),
    'events', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'event_type', e.event_type,
        'order_status', e.order_status,
        'delivery_status', e.delivery_status,
        'description', e.description,
        'location_label', e.location_label,
        'occurred_at', e.occurred_at
      ) order by e.occurred_at), '[]'::jsonb)
      from public.web_order_tracking_events e
      where e.organization_id = o.organization_id and e.order_id = o.id
        and e.is_customer_visible = true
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
