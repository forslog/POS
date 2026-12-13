-- Keep authenticated identity and role checks planner-cacheable in RLS.
-- This migration changes policies only; no application data is modified.

drop policy if exists membership_role_change_select_scoped on public.membership_role_change_requests;
create policy membership_role_change_select_scoped
on public.membership_role_change_requests
for select to authenticated
using (
  requester_uid = (select auth.uid()::text)
  or (select private.has_org_role(organization_id, array['owner','admin']::text[]))
);

drop policy if exists web_order_lines_select_scoped on public.web_order_lines;
create policy web_order_lines_select_scoped
on public.web_order_lines
for select to authenticated
using (
  (select private.has_org_role(organization_id, array['owner','admin','manager']::text[]))
  or exists (
    select 1
    from public.web_orders o
    where o.organization_id = web_order_lines.organization_id
      and o.id = web_order_lines.order_id
      and o.assigned_courier_uid = (select auth.uid()::text)
      and (select private.has_org_role(o.organization_id, array['courier']::text[]))
  )
);

drop policy if exists web_order_tracking_events_scoped_read on public.web_order_tracking_events;
create policy web_order_tracking_events_scoped_read
on public.web_order_tracking_events
for select to authenticated
using (
  (select private.has_org_role(organization_id, array['owner','admin','manager']::text[]))
  or exists (
    select 1
    from public.web_orders o
    where o.organization_id = web_order_tracking_events.organization_id
      and o.id = web_order_tracking_events.order_id
      and o.assigned_courier_uid = (select auth.uid()::text)
      and (select private.has_org_role(o.organization_id, array['courier']::text[]))
  )
);
