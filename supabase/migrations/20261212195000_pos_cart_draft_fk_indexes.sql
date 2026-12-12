-- Cover the cart-draft foreign keys and the active-cart register lookup.
create index if not exists pos_cart_drafts_store_fk_idx
  on public.pos_cart_drafts (organization_id, store_id);
create index if not exists pos_cart_drafts_register_fk_idx
  on public.pos_cart_drafts (organization_id, register_id);
create index if not exists pos_cart_drafts_sale_fk_idx
  on public.pos_cart_drafts (organization_id, sale_id)
  where sale_id is not null;
create index if not exists pos_cart_drafts_active_register_lookup_idx
  on public.pos_cart_drafts (organization_id, store_id, register_id, register_session_id, updated_at desc)
  where status in ('open','parked');
drop index if exists public.pos_cart_drafts_register_active_idx;
