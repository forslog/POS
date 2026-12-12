-- Rebuild only missing stock balance projections from the immutable movement ledger.
-- Existing balances and reserved quantities are never overwritten.
insert into public.stock_balances (
  organization_id, warehouse_id, product_id, variant_id,
  quantity_on_hand, quantity_reserved
)
select
  m.organization_id,
  m.warehouse_id,
  m.product_id,
  m.variant_id,
  sum(m.quantity_delta),
  0
from public.stock_movements m
group by m.organization_id, m.warehouse_id, m.product_id, m.variant_id
on conflict (organization_id, warehouse_id, product_id, variant_id) do nothing;
