drop policy if exists delivery_proofs_update_authorized on storage.objects;
create policy delivery_proofs_update_authorized
on storage.objects for update to authenticated
using (
  bucket_id='delivery-proofs'
  and not exists (
    select 1 from public.cod_collections c where c.signature_storage_path=name
  )
  and exists (
    select 1 from public.web_orders o
    where o.organization_id::text=split_part(name,'/',1)
      and o.id::text=split_part(name,'/',2)
      and (o.assigned_courier_uid=auth.uid()::text
        or private.has_org_role(o.organization_id,array['owner','admin','manager']::text[]))
  )
)
with check (
  bucket_id='delivery-proofs'
  and not exists (
    select 1 from public.cod_collections c where c.signature_storage_path=name
  )
  and exists (
    select 1 from public.web_orders o
    where o.organization_id::text=split_part(name,'/',1)
      and o.id::text=split_part(name,'/',2)
      and (o.assigned_courier_uid=auth.uid()::text
        or private.has_org_role(o.organization_id,array['owner','admin','manager']::text[]))
  )
);
