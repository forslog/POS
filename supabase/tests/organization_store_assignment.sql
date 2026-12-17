-- Rollback-only regression for direct organization/store assignment.
begin;
do $$
declare a record; u record; s record; r jsonb; n integer;
begin
 select m.organization_id,m.firebase_uid actor_uid into a from public.organization_members m
 where m.role in ('owner','admin') and m.status='active' and m.is_active order by m.created_at limit 1;
 select au.id,au.email into u from auth.users au
 where au.email_confirmed_at is not null and au.deleted_at is null and au.id::text<>a.actor_uid
 and not exists(select 1 from public.organization_members m where m.organization_id=a.organization_id and m.firebase_uid=au.id::text)
 order by au.created_at limit 1;
 select st.id into s from public.stores st where st.organization_id=a.organization_id and st.status='active' and st.deleted_at is null order by st.created_at limit 1;
 if a.organization_id is null or u.id is null or s.id is null then raise notice 'SKIP: assignment fixture unavailable'; return; end if;
 perform set_config('request.jwt.claim.sub',a.actor_uid,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a.actor_uid,'role','authenticated')::text,true);
 r:=public.pos_assign_organization_member_by_email(jsonb_build_object('organization_id',a.organization_id,'email',u.email,'role','cashier','store_ids',jsonb_build_array(s.id)));
 if r->>'user_id'<>u.id::text or r->>'role'<>'cashier' then raise exception 'assignment_result_mismatch'; end if;
 select count(*) into n from public.organization_members m join public.member_store_scopes ms
 on ms.organization_id=m.organization_id and ms.member_id=m.id
 where m.organization_id=a.organization_id and m.firebase_uid=u.id::text and m.role='cashier'
 and m.status='active' and m.is_active and ms.store_id=s.id;
 if n<>1 then raise exception 'assignment_not_persisted'; end if;
end $$;
rollback;
