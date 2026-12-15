-- Keep the organization role-change request RPC result types aligned with its RETURNS TABLE contract.
-- In particular, auth.users.email is varchar while requester_email is declared text.
CREATE OR REPLACE FUNCTION public.pos_list_org_role_change_requests(
  p_organization_id uuid,
  p_status text DEFAULT 'pending'::text
)
RETURNS TABLE (
  id uuid,
  organization_id uuid,
  requester_uid text,
  requester_email text,
  display_name text,
  previous_role text,
  requested_role text,
  reason text,
  status text,
  requested_at timestamp with time zone
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF NOT private.has_org_role(
    p_organization_id,
    ARRAY['owner','admin']::text[]
  ) THEN
    RAISE EXCEPTION 'organization_admin_required'
      USING errcode = '42501';
  END IF;

  RETURN QUERY
  SELECT
    r.id::uuid,
    r.organization_id::uuid,
    r.requester_uid::text,
    COALESCE(u.email::text, '')::text,
    m.display_name::text,
    r.previous_role::text,
    r.requested_role::text,
    r.reason::text,
    r.status::text,
    r.requested_at::timestamptz
  FROM public.membership_role_change_requests r
  LEFT JOIN auth.users u
    ON u.id::text = r.requester_uid
  LEFT JOIN public.organization_members m
    ON m.organization_id = r.organization_id
    AND m.firebase_uid = r.requester_uid
  WHERE r.organization_id = p_organization_id
    AND (p_status IS NULL OR r.status = p_status)
  ORDER BY r.requested_at DESC
  LIMIT 100;
END;
$function$;

REVOKE ALL ON FUNCTION public.pos_list_org_role_change_requests(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_list_org_role_change_requests(uuid, text) TO authenticated;
