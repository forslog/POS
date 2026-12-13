-- Delivery signatures are append-only evidence. Upload uses INSERT with upsert=false;
-- no authenticated client needs UPDATE on this bucket. Redraws use a new idempotency key/path.
drop policy if exists delivery_proofs_update_authorized on storage.objects;
