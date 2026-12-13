create index if not exists pos_cart_drafts_session_fk_idx
  on public.pos_cart_drafts (organization_id, register_session_id);
