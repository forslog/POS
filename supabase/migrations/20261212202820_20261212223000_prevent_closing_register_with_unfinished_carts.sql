-- A register session cannot close while an unfinished cart would become stranded.
create or replace function public.pos_close_register_session(
  p_organization_id uuid,
  p_session_id uuid,
  p_closing_cash_minor bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
  v_member public.organization_members%rowtype;
  v_session public.register_sessions%rowtype;
  v_expected bigint;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_closing_cash_minor is null or p_closing_cash_minor < 0 then
    raise exception 'invalid_closing_cash' using errcode = '22023';
  end if;

  select * into v_session
  from public.register_sessions
  where organization_id = p_organization_id and id = p_session_id
  for update;
  if not found or v_session.status <> 'open' then
    raise exception 'open_register_session_not_found' using errcode = 'P0002';
  end if;

  select * into v_member
  from public.organization_members m
  where m.organization_id = p_organization_id
    and m.firebase_uid = v_uid and m.is_active = true and m.status = 'active'
  for share;

  if not found or v_member.role not in ('owner','admin','manager','cashier') then
    raise exception 'register_session_permission_denied' using errcode = '42501';
  end if;
  if v_member.role not in ('owner','admin') and not exists (
    select 1 from public.member_store_scopes s
    where s.organization_id = p_organization_id
      and s.member_id = v_member.id and s.store_id = v_session.store_id
  ) then
    raise exception 'store_scope_denied' using errcode = '42501';
  end if;

  -- Draft saves lock this same session row, so this check cannot race with a save.
  if exists (
    select 1 from public.pos_cart_drafts d
    where d.organization_id = p_organization_id
      and d.register_session_id = p_session_id
      and d.status in ('open','parked')
  ) then
    raise exception 'register_session_has_unfinished_carts'
      using errcode = '55006',
            hint = 'Reprenez puis encaissez, ou annulez les paniers ouverts/suspendus avant de clôturer la caisse.';
  end if;

  select v_session.opening_cash_minor + coalesce(sum(p.amount_minor),0)
    into v_expected
  from public.payments p
  join public.sales s on s.organization_id = p.organization_id and s.id = p.sale_id
  where p.organization_id = p_organization_id
    and s.register_session_id = p_session_id
    and p.payment_method = 'cash' and p.status = 'captured';

  update public.register_sessions
  set status = 'closed',
      closing_cash_minor = p_closing_cash_minor,
      expected_cash_minor = v_expected,
      closed_by = v_uid,
      closed_at = now(),
      updated_at = now()
  where organization_id = p_organization_id and id = p_session_id
  returning * into v_session;

  return jsonb_build_object(
    'id', v_session.id,
    'status', v_session.status,
    'opening_cash_minor', v_session.opening_cash_minor,
    'closing_cash_minor', v_session.closing_cash_minor,
    'expected_cash_minor', v_session.expected_cash_minor,
    'variance_minor', v_session.closing_cash_minor - v_session.expected_cash_minor,
    'closed_at', v_session.closed_at
  );
end;
$$;

create or replace function public.pos_transition_cart_draft(
  p_organization_id uuid,
  p_draft_id uuid,
  p_expected_version integer,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid text := auth.uid()::text;
  v_member public.organization_members%rowtype;
  v_row public.pos_cart_drafts%rowtype;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_status not in ('open','parked','cancelled') then
    raise exception 'invalid_cart_draft_status' using errcode = '22023';
  end if;

  select * into v_row
  from public.pos_cart_drafts
  where organization_id = p_organization_id and id = p_draft_id
  for update;
  if not found or v_row.status not in ('open','parked') then
    raise exception 'cart_draft_not_editable' using errcode = '55000';
  end if;

  select * into v_member
  from public.organization_members m
  where m.organization_id = p_organization_id
    and m.firebase_uid = v_uid and m.is_active = true and m.status = 'active'
  for share;

  if not found or v_member.role not in ('owner','admin','manager','cashier')
     or not private.has_store_access(p_organization_id,v_row.store_id) then
    raise exception 'cart_draft_permission_denied' using errcode = '42501';
  end if;
  if v_row.version <> p_expected_version then
    raise exception 'cart_draft_version_conflict:%',v_row.version using errcode = '40001';
  end if;

  if p_status = 'open' and not exists (
    select 1 from public.register_sessions rs
    where rs.organization_id = p_organization_id
      and rs.id = v_row.register_session_id
      and rs.status = 'open'
  ) then
    raise exception 'cart_draft_register_session_closed'
      using errcode = '55006';
  end if;

  update public.pos_cart_drafts
  set status = p_status, version = version + 1, updated_at = now()
  where organization_id = p_organization_id and id = p_draft_id
  returning * into v_row;

  return jsonb_build_object('id',v_row.id,'status',v_row.status,'version',v_row.version);
end;
$$;

revoke all on function public.pos_close_register_session(uuid,uuid,bigint) from public,anon;
grant execute on function public.pos_close_register_session(uuid,uuid,bigint) to authenticated;
revoke all on function public.pos_transition_cart_draft(uuid,uuid,integer,text) from public,anon;
grant execute on function public.pos_transition_cart_draft(uuid,uuid,integer,text) to authenticated;
