create or replace function public.pos_create_customer_account_by_email(
  p_name text,
  p_admin_email text,
  p_max_organizations integer default 1
) returns jsonb
language plpgsql security definer
set search_path = ''
as $function$
declare
  v_admin_id uuid;
begin
  if not private.is_system_owner() then
    raise exception 'system_owner_required' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_admin_email,''))) < 5 or position('@' in p_admin_email) < 2 then
    raise exception 'invalid_account_admin_email' using errcode = '22023';
  end if;
  select u.id into v_admin_id
  from auth.users u
  where lower(u.email) = lower(btrim(p_admin_email))
    and u.email_confirmed_at is not null
    and u.deleted_at is null
  limit 1;
  if v_admin_id is null then
    raise exception 'confirmed_account_admin_user_not_found' using errcode = 'P0002';
  end if;
  return public.pos_create_customer_account(p_name,v_admin_id,p_max_organizations);
end;
$function$;
revoke all on function public.pos_create_customer_account_by_email(text,text,integer) from public, anon;
grant execute on function public.pos_create_customer_account_by_email(text,text,integer) to authenticated;
