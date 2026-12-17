-- Collapse the legacy per-organization admin mode into the single organization
-- account model. Preserve one active delegated admin per buyer account.
with ranked_scoped_admins as (
  select
    m.id,
    m.account_id,
    row_number() over (partition by m.account_id order by m.created_at,m.id) as rn,
    exists (
      select 1 from public.customer_account_members g
      where g.account_id=m.account_id and g.role='account_admin'
        and g.organization_id is null and g.status='active'
    ) as has_global_admin
  from public.customer_account_members m
  where m.role='account_admin' and m.organization_id is not null and m.status='active'
)
update public.customer_account_members m
set organization_id=null,updated_at=now()
from ranked_scoped_admins r
where m.id=r.id and r.rn=1 and not r.has_global_admin;

update public.customer_account_members m
set status='suspended',updated_at=now()
where m.role='account_admin' and m.organization_id is not null and m.status='active';

update public.customer_accounts
set admin_mode='single_admin',updated_at=now()
where admin_mode<>'single_admin';

alter table public.customer_accounts
  drop constraint if exists customer_accounts_admin_mode_check;
alter table public.customer_accounts
  add constraint customer_accounts_admin_mode_check check (admin_mode='single_admin');

create or replace function public.pos_set_customer_account_admin_mode(
  p_account_id uuid,
  p_admin_mode text
) returns jsonb
language plpgsql security definer
set search_path = ''
as $function$
begin
  if not private.has_customer_account_role(p_account_id,array['account_owner']::text[]) then
    raise exception 'account_owner_required' using errcode='42501';
  end if;
  if p_admin_mode <> 'single_admin' then
    raise exception 'single_organization_admin_mode_required' using errcode='22023';
  end if;
  update public.customer_accounts
  set admin_mode='single_admin',updated_at=now()
  where id=p_account_id and status='active';
  if not found then raise exception 'customer_account_not_found' using errcode='P0002'; end if;
  return jsonb_build_object('ok',true,'account_id',p_account_id,'admin_mode','single_admin');
end;
$function$;
revoke all on function public.pos_set_customer_account_admin_mode(uuid,text) from public,anon;
grant execute on function public.pos_set_customer_account_admin_mode(uuid,text) to authenticated;
