-- Cover foreign-key lookup and delete/update checks introduced by demo lineage
-- and goods receipt hardening. These are prefix indexes matching the FK columns.
create index if not exists demo_population_batches_org_store_fk_idx
  on public.demo_population_batches (organization_id, store_id);

create index if not exists goods_receipt_lines_demo_batch_fk_idx
  on public.goods_receipt_lines (demo_population_batch_id);

create index if not exists goods_receipt_lines_product_fk_idx
  on public.goods_receipt_lines (organization_id, product_id);

create index if not exists goods_receipt_lines_variant_fk_idx
  on public.goods_receipt_lines (organization_id, variant_id);
