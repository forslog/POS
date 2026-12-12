-- Rebuild an absent stock balance projection from the immutable movement ledger.
-- This is required for organizations whose stock was seeded before stock_balances existed.

create or replace function private.initialize_stock_balance_from_ledger()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_ledger_balance numeric;
begin
  if new.quantity_on_hand = 0 then
    select coalesce(sum(sm.quantity_delta), 0)
      into v_ledger_balance
    from public.stock_movements sm
    where sm.organization_id = new.organization_id
      and sm.warehouse_id = new.warehouse_id
      and sm.product_id = new.product_id
      and sm.variant_id is not distinct from new.variant_id;
    new.quantity_on_hand := v_ledger_balance;
  end if;
  return new;
end;
$$;

drop trigger if exists stock_balances_initialize_from_ledger on public.stock_balances;
create trigger stock_balances_initialize_from_ledger
before insert on public.stock_balances
for each row execute function private.initialize_stock_balance_from_ledger();

