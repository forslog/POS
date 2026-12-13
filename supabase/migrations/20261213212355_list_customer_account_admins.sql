-- Expose only the account administrators of customer accounts the caller administers.
create or replace function public.pos_list_my_customer_account_admins()
returns table (
  account_id uuid,
  user_id uuid,
  email text,
  display_name text,
  status text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'authentication_required' using errcode='42501';
  end if;

  return query
  select m.account_id,
         m.user_id,
         u.email::text,
         coalesce(nullif(u.raw_user_meta_data->>'full_name',''),u.email)::text as display_name,
         m.status,
         m.created_at
  from public.customer_account_members m
  join public.customer_accounts a on a.id=m.account_id
  join auth.users u on u.id=m.user_id
  where a.status='active'
    and m.role='account_admin'
    and exists (
      select 1
      from public.customer_account_members self
      where self.account_id=m.account_id
        and self.user_id=auth.uid()
        and self.role='account_admin'
        and self.status='active'
    )
  order by m.created_at,m.user_id;
end;
$function$;
revoke all on function public.pos_list_my_customer_account_admins() from public, anon;
grant execute on function public.pos_list_my_customer_account_admins() to authenticated;
