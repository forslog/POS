-- Ensure existing buyer accounts can enter their already-provisioned single organization.
insert into public.organization_members(
  organization_id,firebase_uid,email,display_name,role,status,joined_at,is_active
)
select
  o.id,
  u.id::text,
  u.email,
  coalesce(u.raw_user_meta_data->>'full_name',u.email),
  'owner',
  'active',
  now(),
  true
from public.customer_account_members m
join public.customer_accounts a on a.id=m.account_id and a.status='active'
join public.organizations o on o.customer_account_id=a.id and o.deleted_at is null and o.status='active'
join auth.users u on u.id=m.user_id and u.email_confirmed_at is not null and u.deleted_at is null
where m.role='account_owner' and m.status='active'
on conflict (organization_id,firebase_uid) do nothing;
