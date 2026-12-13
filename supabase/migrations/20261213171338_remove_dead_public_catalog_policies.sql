-- Public catalog reads are served only by the two reviewed storefront RPCs.
-- Direct anon table grants have been revoked, so these table policies are dead paths.
drop policy if exists brands_public_catalog on public.brands;
drop policy if exists categories_public_catalog on public.categories;
drop policy if exists product_prices_public_catalog on public.product_prices;
drop policy if exists products_public_catalog on public.products;

drop policy if exists keepalive_anon_insert on public.keepalive_pings;
create policy keepalive_anon_insert
on public.keepalive_pings
for insert to anon
with check (
  id > 0
  and label ~ '^ping [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([+-][0-9]{2}(:[0-9]{2})?|Z)$'
  and note ~ '^mis à jour [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([+-][0-9]{2}(:[0-9]{2})?|Z)$'
  and updated_at is not null
  and updated_at >= now() - interval '10 minutes'
  and updated_at <= now() + interval '2 minutes'
);
