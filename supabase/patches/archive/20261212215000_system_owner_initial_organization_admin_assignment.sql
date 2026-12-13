-- ARCHIVE ONLY — Supabase records this migration name twice, at versions
-- 20261212190504 and 20261212190519. The original migration source/version mapping
-- cannot be proven from the available history. Do NOT apply or rename this file
-- until the two remote entries are reconciled from their original source.
create or replace function public.pos_assign_organization_admin(
  p_organization_id uuid,
  p_admin_email text
)
returns jsonb
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_user auth.users%rowtype;
  v_email text := lower(trim(coalesce(p_admin_email,'')));
  v_actor text := auth.uid()::text;
begin
  if not private.is_system_owner() then
    raise exception 'system_owner_required' using errcode='42501';
  end if;
  if v_email='' or length(v_email)>254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'invalid_admin_email' using errcode='22023';
  end if;
  if not exists(select 1 from public.organizations o
    where o.id=p_organization_id and o.status='active' and o.deleted_at is null) then
    raise exception 'organization_not_available' using errcode='P0002';
  end if;
  select * into v_user from auth.users u
  where lower(u.email)=v_email and u.email_confirmed_at is not null
  order by u.created_at limit 1;
  if v_user.id is null then
    raise exception 'confirmed_user_account_not_found' using errcode='P0002';
  end if;
  if exists(select 1 from public.organization_members m
    where m.organization_id=p_organization_id and m.firebase_uid=v_user.id::text) then
    raise exception 'user_already_has_organization_membership' using errcode='23505';
  end if;
  insert into public.organization_members(
    organization_id,firebase_uid,email,display_name,role,status,invited_by,
    joined_at,is_active,max_discount_bps,max_refund_minor
  ) values(
    p_organization_id,v_user.id::text,v_user.email,
    coalesce(nullif(v_user.raw_user_meta_data->>'full_name',''),v_user.email),
    'admin','active',v_actor,now(),true,0,0
  );
  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,after_data)
  values(p_organization_id,v_actor,'organization.initial_admin_assigned',
    'organization_member',jsonb_build_object('user_id',v_user.id,'email',v_user.email,'role','admin'));
  insert into public.admin_notifications(
    organization_id,recipient_uid,notification_type,title,message,entity_type
  ) values(p_organization_id,v_user.id::text,'organization_admin_assigned',
    'Vous êtes administrateur',
    'Votre compte a été désigné administrateur de cette organisation.',
    'organization');
  return jsonb_build_object('organization_id',p_organization_id,
    'user_id',v_user.id,'email',v_user.email,'role','admin');
end;
$function$;
revoke all on function public.pos_assign_organization_admin(uuid,text) from public,anon;
grant execute on function public.pos_assign_organization_admin(uuid,text) to authenticated;
