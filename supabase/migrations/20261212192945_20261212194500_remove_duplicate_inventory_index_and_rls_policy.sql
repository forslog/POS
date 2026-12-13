-- Remove duplicate unique index; keep the original index used by stock identity.
drop index if exists public.stock_balances_identity_nulls_not_distinct_uidx;

-- Avoid overlapping permissive SELECT policies for admins while preserving
-- scoped SELECT access for managers and full writes for organization admins.
drop policy if exists devices_manage_admin on public.devices;

create policy devices_insert_admin
on public.devices for insert to authenticated
with check (private.has_org_role(organization_id, array['owner','admin']));

create policy devices_update_admin
on public.devices for update to authenticated
using (private.has_org_role(organization_id, array['owner','admin']))
with check (private.has_org_role(organization_id, array['owner','admin']));

create policy devices_delete_admin
on public.devices for delete to authenticated
using (private.has_org_role(organization_id, array['owner','admin']));
