-- Add indexes supporting FK lookups and referential actions.
CREATE INDEX IF NOT EXISTS idx_customer_account_audit_events_actor_uid
  ON private.customer_account_audit_events (actor_uid);

CREATE INDEX IF NOT EXISTS idx_demo_population_ledger_refs_batch_id
  ON private.demo_population_ledger_refs (batch_id);

CREATE INDEX IF NOT EXISTS idx_cod_collections_reconciliation_id
  ON public.cod_collections (reconciliation_id);
