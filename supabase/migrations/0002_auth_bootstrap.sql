-- Bootstrap atomique de la première organisation après authentification Firebase.
-- Appelable uniquement par le backend avec la clé Supabase service_role.
create or replace function public.bootstrap_organization(
  p_firebase_uid text,
  p_organization_name text,
  p_display_name text
)
returns table (organization_id uuid, member_id uuid)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_organization_id uuid;
  v_member_id uuid;
  v_name text := btrim(p_organization_name);
  v_display_name text := btrim(p_display_name);
begin
  if p_firebase_uid is null or length(p_firebase_uid) < 1 or length(p_firebase_uid) > 128 then
    raise exception 'invalid_firebase_uid' using errcode = '22023';
  end if;
  if v_name is null or length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'invalid_organization_name' using errcode = '22023';
  end if;
  if v_display_name is null or length(v_display_name) < 1 or length(v_display_name) > 120 then
    v_display_name := 'Owner';
  end if;

  -- Sérialise les créations concurrentes pour un même UID.
  perform pg_advisory_xact_lock(hashtextextended(p_firebase_uid, 0));

  if exists (
    select 1 from public.organization_members
    where firebase_uid = p_firebase_uid and is_active = true
  ) then
    raise exception 'active_membership_already_exists' using errcode = '23505';
  end if;

  insert into public.organizations (name) values (v_name)
  returning id into v_organization_id;

  insert into public.organization_members (
    organization_id, firebase_uid, display_name, role, is_active
  ) values (
    v_organization_id, p_firebase_uid, v_display_name, 'owner', true
  )
  returning id into v_member_id;

  return query select v_organization_id, v_member_id;
end;
$$;

revoke all on function public.bootstrap_organization(text, text, text) from public;
revoke all on function public.bootstrap_organization(text, text, text) from anon, authenticated;
grant execute on function public.bootstrap_organization(text, text, text) to service_role;
