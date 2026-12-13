-- One-click, deterministic, tenant-scoped demo population.
-- All writes happen in one PostgreSQL transaction; no external catalogue dependencies.
create table if not exists public.demo_population_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  store_id uuid not null,
  batch_key text not null,
  created_by text not null,
  status text not null default 'active' check (status in ('active','partial','cleaned')),
  counts jsonb not null default '{}'::jsonb,
  product_ids uuid[] not null default '{}',
  category_ids uuid[] not null default '{}',
  brand_ids uuid[] not null default '{}',
  customer_ids uuid[] not null default '{}',
  order_ids uuid[] not null default '{}',
  stock_balance_ids uuid[] not null default '{}',
  stock_movement_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  cleaned_at timestamptz,
  unique (organization_id, batch_key),
  foreign key (organization_id, store_id) references public.stores(organization_id,id) on delete restrict
);

alter table public.demo_population_batches enable row level security;
revoke all on public.demo_population_batches from public, anon, authenticated;

create or replace function private.pos_populate_demo_data_internal(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_store uuid := nullif(p_request->>'store_id','')::uuid;
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_preset text := coalesce(nullif(p_request->>'preset',''),'standard');
  v_batch uuid;
  v_short text;
  v_existing public.mutation_receipts%rowtype;
  v_hash text;
  v_warehouse uuid;
  v_tax_bps integer;
  v_product_count integer;
  v_customer_count integer;
  v_order_count integer;
  v_category_ids uuid[] := '{}';
  v_brand_ids uuid[] := '{}';
  v_product_ids uuid[] := '{}';
  v_customer_ids uuid[] := '{}';
  v_order_ids uuid[] := '{}';
  v_balance_ids uuid[] := '{}';
  v_movement_ids uuid[] := '{}';
  v_category_id uuid;
  v_brand_id uuid;
  v_product_id uuid;
  v_customer_id uuid;
  v_order_id uuid;
  v_balance_id uuid;
  v_movement_id uuid;
  v_item jsonb;
  v_i integer;
  v_j integer;
  v_qty numeric;
  v_price bigint;
  v_cost bigint;
  v_subtotal bigint;
  v_tax bigint;
  v_total bigint;
  v_line_tax bigint;
  v_line_qty numeric;
  v_initial_stock numeric;
  v_status text;
  v_delivery text;
  v_payment text;
  v_name text;
  v_phone text;
  v_email text;
  v_result jsonb;
  v_catalog jsonb := '[
    {"sku":"ROBINET-001","name":"Mitigeur lavabo chromé","category":"Robinetterie","brand":"AquaPro","price":389000,"cost":245000,"stock":32,"unit":"pièce","description":"Mitigeur de lavabo finition chrome, cartouche céramique."},
    {"sku":"ROBINET-002","name":"Mitigeur douche thermostatique","category":"Robinetterie","brand":"AquaPro","price":895000,"cost":620000,"stock":18,"unit":"pièce","description":"Mitigeur thermostatique pour douche."},
    {"sku":"ROBINET-003","name":"Robinet cuisine orientable","category":"Robinetterie","brand":"HydroPlus","price":465000,"cost":298000,"stock":24,"unit":"pièce","description":"Robinet d'évier orientable avec bec haut."},
    {"sku":"ROBINET-004","name":"Mélangeur mural double commande","category":"Robinetterie","brand":"HydroPlus","price":315000,"cost":205000,"stock":20,"unit":"pièce","description":"Mélangeur mural pour lavabo ou évier."},
    {"sku":"RACCORD-001","name":"Coude PVC pression 20 mm","category":"Raccords PVC","brand":"PipeTech","price":8500,"cost":4200,"stock":120,"unit":"pièce","description":"Coude PVC pression 90 degrés, diamètre 20 mm."},
    {"sku":"RACCORD-002","name":"Té PVC pression 25 mm","category":"Raccords PVC","brand":"PipeTech","price":12500,"cost":6800,"stock":95,"unit":"pièce","description":"Raccord en T PVC pression, diamètre 25 mm."},
    {"sku":"RACCORD-003","name":"Manchon PVC 32 mm","category":"Raccords PVC","brand":"PipeTech","price":6500,"cost":3200,"stock":140,"unit":"pièce","description":"Manchon de raccordement PVC, diamètre 32 mm."},
    {"sku":"RACCORD-004","name":"Réduction PVC 40/32 mm","category":"Raccords PVC","brand":"PipeTech","price":9500,"cost":5100,"stock":85,"unit":"pièce","description":"Réduction PVC pour évacuation 40 vers 32 mm."},
    {"sku":"TUBE-001","name":"Tube multicouche 16 mm — 50 m","category":"Tubes & flexibles","brand":"ThermoLine","price":785000,"cost":590000,"stock":14,"unit":"rouleau","description":"Tube multicouche pour alimentation sanitaire, couronne de 50 mètres."},
    {"sku":"TUBE-002","name":"Tube PER bleu 16 mm","category":"Tubes & flexibles","brand":"ThermoLine","price":18500,"cost":11200,"stock":110,"unit":"mètre","description":"Tube PER bleu pour réseau d'eau froide."},
    {"sku":"TUBE-003","name":"Flexible sanitaire inox 40 cm","category":"Tubes & flexibles","brand":"AquaPro","price":14500,"cost":7900,"stock":75,"unit":"pièce","description":"Flexible inox tressé pour raccordement sanitaire."},
    {"sku":"TUBE-004","name":"Flexible douche 1,5 m","category":"Tubes & flexibles","brand":"AquaPro","price":22500,"cost":12800,"stock":60,"unit":"pièce","description":"Flexible de douche renforcé, longueur 1,5 m."},
    {"sku":"VANNE-001","name":"Vanne à bille laiton 1/2 pouce","category":"Vannes & clapets","brand":"HydroPlus","price":28500,"cost":17400,"stock":58,"unit":"pièce","description":"Vanne d'arrêt à bille en laiton, raccord 1/2 pouce."},
    {"sku":"VANNE-002","name":"Vanne à bille laiton 3/4 pouce","category":"Vannes & clapets","brand":"HydroPlus","price":39500,"cost":24800,"stock":42,"unit":"pièce","description":"Vanne d'arrêt à bille en laiton, raccord 3/4 pouce."},
    {"sku":"VANNE-003","name":"Clapet anti-retour 1 pouce","category":"Vannes & clapets","brand":"PipeTech","price":68500,"cost":43200,"stock":25,"unit":"pièce","description":"Clapet anti-retour pour réseau d'eau."},
    {"sku":"VANNE-004","name":"Robinet flotteur universel","category":"Vannes & clapets","brand":"HydroPlus","price":32500,"cost":19800,"stock":38,"unit":"pièce","description":"Robinet flotteur pour mécanisme de chasse."},
    {"sku":"SDB-001","name":"Pommeau de douche 3 jets","category":"Salle de bain","brand":"AquaPro","price":29500,"cost":16500,"stock":48,"unit":"pièce","description":"Pommeau de douche à trois modes de jet."},
    {"sku":"SDB-002","name":"Kit douchette hygiénique","category":"Salle de bain","brand":"AquaPro","price":42500,"cost":26500,"stock":36,"unit":"kit","description":"Kit douchette avec flexible et support mural."},
    {"sku":"SDB-003","name":"Siphon lavabo réglable","category":"Salle de bain","brand":"PipeTech","price":18500,"cost":9800,"stock":55,"unit":"pièce","description":"Siphon réglable pour lavabo, sortie standard."},
    {"sku":"SDB-004","name":"Mécanisme chasse double débit","category":"Salle de bain","brand":"ThermoLine","price":56500,"cost":36500,"stock":28,"unit":"pièce","description":"Mécanisme de chasse d'eau double débit."},
    {"sku":"CHAUFFE-001","name":"Chauffe-eau électrique 50 L","category":"Chauffe-eau","brand":"ThermoLine","price":1890000,"cost":1510000,"stock":8,"unit":"pièce","description":"Chauffe-eau électrique à accumulation, capacité 50 litres."},
    {"sku":"CHAUFFE-002","name":"Groupe de sécurité chauffe-eau","category":"Chauffe-eau","brand":"HydroPlus","price":48500,"cost":31200,"stock":22,"unit":"pièce","description":"Groupe de sécurité pour chauffe-eau à accumulation."},
    {"sku":"EVAC-001","name":"Tube évacuation PVC  Ø40 — 2 m","category":"Évacuation","brand":"PipeTech","price":22500,"cost":14200,"stock":65,"unit":"barre","description":"Tube PVC d'évacuation, diamètre 40 mm, longueur 2 mètres."},
    {"sku":"EVAC-002","name":"Grille de siphon inox 100 mm","category":"Évacuation","brand":"AquaPro","price":16500,"cost":8900,"stock":44,"unit":"pièce","description":"Grille inox pour siphon de sol, diamètre 100 mm."}
  ]'::jsonb;
  v_names text[] := array['Samir Benali','Nadia Bensaid','Karim Amrani','Lina Haddad','Yacine Merabet','Amel Kaci','Rachid Mansouri','Sara Belkacem','Mehdi Saadi','Ines Cherif','Nabil Ait Ali','Meriem Boudiaf','Farid Gacem','Sonia Bekkouche','Walid Benaissa','Dounia Hamidi','Bilal Khelifi','Leila Mokrani','Omar Tabet','Nour Belhadj'];
  v_wilayas text[] := array['Oran','Alger','Mostaganem','Sidi Bel Abbès','Tlemcen','Aïn Témouchent'];
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_org is null or v_store is null or v_key is null or length(v_key)<12 or length(v_key)>200
     or v_preset not in ('small','standard','large') then
    raise exception 'invalid_populate_request' using errcode='22023';
  end if;
  if not private.has_org_role(v_org, array['owner','admin']) then
    raise exception 'populate_permission_denied' using errcode='42501';
  end if;
  if not exists(select 1 from public.organizations where id=v_org and status='active' and deleted_at is null) then
    raise exception 'organization_not_active' using errcode='42501';
  end if;
  select w.id into v_warehouse
  from public.warehouses w
  where w.organization_id=v_org and w.store_id=v_store and w.status='active'
  order by w.is_default desc, w.created_at asc limit 1;
  if v_warehouse is null or not exists(select 1 from public.stores s where s.organization_id=v_org and s.id=v_store and s.status='active' and s.deleted_at is null) then
    raise exception 'active_store_and_warehouse_required' using errcode='22023';
  end if;

  v_product_count := case v_preset when 'small' then 12 else 24 end;
  v_customer_count := case v_preset when 'small' then 6 when 'standard' then 12 else 20 end;
  v_order_count := case v_preset when 'small' then 8 when 'standard' then 16 else 24 end;
  v_hash := md5((p_request - 'idempotency_key')::text);
  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':populate:' || v_key, 17));
  select * into v_existing from public.mutation_receipts
  where organization_id=v_org and idempotency_key=v_key for update;
  if found then
    if v_existing.payload_hash<>v_hash then raise exception 'idempotency_key_payload_conflict' using errcode='23505'; end if;
    return v_existing.result || jsonb_build_object('replayed',true);
  end if;
  select coalesce(default_tax_bps,1900) into v_tax_bps from public.organizations where id=v_org;
  v_batch := gen_random_uuid();
  v_short := upper(substr(replace(v_batch::text,'-',''),1,8));

  for v_item in select value from jsonb_array_elements('[
    {"name":"Robinetterie","slug":"robinetterie"},
    {"name":"Raccords PVC","slug":"raccords-pvc"},
    {"name":"Tubes & flexibles","slug":"tubes-flexibles"},
    {"name":"Vannes & clapets","slug":"vannes-clapets"},
    {"name":"Salle de bain","slug":"salle-de-bain"},
    {"name":"Chauffe-eau","slug":"chauffe-eau"},
    {"name":"Évacuation","slug":"evacuation"}
  ]'::jsonb)
  loop
    insert into public.categories(organization_id,name,slug,description,sort_order,is_active,tax_bps)
    values(v_org,v_item->>'name','pop-'||lower(v_short)||'-'||(v_item->>'slug'),'Catégorie de démonstration Populate',array_position(array['Robinetterie','Raccords PVC','Tubes & flexibles','Vannes & clapets','Salle de bain','Chauffe-eau','Évacuation'],v_item->>'name'),true,v_tax_bps)
    returning id into v_category_id;
    v_category_ids := array_append(v_category_ids,v_category_id);
  end loop;

  for v_item in select value from jsonb_array_elements('[{"name":"AquaPro","slug":"aquapro"},{"name":"HydroPlus","slug":"hydroplus"},{"name":"PipeTech","slug":"pipetech"},{"name":"ThermoLine","slug":"thermoline"}]'::jsonb)
  loop
    insert into public.brands(organization_id,name,slug)
    values(v_org,v_item->>'name','pop-'||lower(v_short)||'-'||(v_item->>'slug'))
    returning id into v_brand_id;
    v_brand_ids := array_append(v_brand_ids,v_brand_id);
  end loop;

  for v_i in 1..v_product_count loop
    v_item := v_catalog->(v_i-1);
    select id into v_category_id from public.categories where organization_id=v_org and slug='pop-'||lower(v_short)||'-'||case v_item->>'category'
      when 'Robinetterie' then 'robinetterie' when 'Raccords PVC' then 'raccords-pvc'
      when 'Tubes & flexibles' then 'tubes-flexibles' when 'Vannes & clapets' then 'vannes-clapets'
      when 'Salle de bain' then 'salle-de-bain' when 'Chauffe-eau' then 'chauffe-eau' else 'evacuation' end;
    select id into v_brand_id from public.brands where organization_id=v_org and slug='pop-'||lower(v_short)||'-'||lower(replace(v_item->>'brand',' ',''));
    v_initial_stock := (v_item->>'stock')::numeric;
    insert into public.products(
      organization_id,category_id,brand_id,sku,name,description,product_type,unit,track_stock,
      allow_negative_stock,is_active,metadata,barcode,category,unit_price_minor,cost_price_minor,
      tax_bps,allow_offline_sale,is_public,is_demo
    ) values(
      v_org,v_category_id,v_brand_id,'POP-'||v_short||'-'||lpad(v_i::text,4,'0'),
      v_item->>'name',v_item->>'description','standard',v_item->>'unit',true,false,true,
      jsonb_build_object('demo',true,'demo_population',true,'demo_population_batch_id',v_batch::text,'demo_image_placeholder',true),
      null,v_item->>'category',(v_item->>'price')::bigint,(v_item->>'cost')::bigint,
      v_tax_bps,true,true,true
    ) returning id into v_product_id;
    v_product_ids := array_append(v_product_ids,v_product_id);

    insert into public.stock_balances(organization_id,warehouse_id,product_id,quantity_on_hand,quantity_reserved)
    values(v_org,v_warehouse,v_product_id,v_initial_stock,0)
    returning id into v_balance_id;
    v_balance_ids := array_append(v_balance_ids,v_balance_id);

    insert into public.stock_movements(
      organization_id,warehouse_id,product_id,movement_type,quantity_delta,unit_cost_minor,
      currency,source_type,source_id,idempotency_key,actor_uid,occurred_at
    ) values(
      v_org,v_warehouse,v_product_id,'demo_initial_stock',v_initial_stock,(v_item->>'cost')::bigint,
      'DZD','demo_populate',v_batch,'populate:'||v_batch::text||':stock:'||v_i,v_uid,now()
    ) returning id into v_movement_id;
    v_movement_ids := array_append(v_movement_ids,v_movement_id);
  end loop;

  for v_i in 1..v_customer_count loop
    v_name := v_names[v_i];
    v_phone := '055000' || lpad((1000+v_i)::text,4,'0');
    v_email := 'populate.'||lower(v_short)||'.'||v_i||'@example.invalid';
    insert into public.customers(organization_id,customer_code,full_name,email,phone,notes,metadata,is_active)
    values(v_org,'POP-'||v_short||'-C'||lpad(v_i::text,3,'0'),v_name,v_email,v_phone,
      'Compte fictif généré pour démonstration Populate.',
      jsonb_build_object('demo_population',true,'demo_population_batch_id',v_batch::text),true)
    returning id into v_customer_id;
    v_customer_ids := array_append(v_customer_ids,v_customer_id);
  end loop;

  for v_i in 1..v_order_count loop
    v_customer_id := v_customer_ids[((v_i-1) % v_customer_count)+1];
    select full_name,phone,email into v_name,v_phone,v_email from public.customers where id=v_customer_id;
    v_status := case
      when v_i > floor(v_order_count*0.75) then 'completed'
      when v_i % 4 = 1 then 'placed'
      when v_i % 4 = 2 then 'accepted'
      when v_i % 4 = 3 then 'preparing'
      else 'ready_for_dispatch' end;
    v_delivery := case when v_status='completed' then 'delivered' when v_status='ready_for_dispatch' then 'in_transit' when v_status='placed' then 'not_scheduled' else 'scheduled' end;
    v_payment := case when v_status='completed' then 'collected' else 'pending_collection' end;
    v_subtotal := 0;
    for v_j in 1..2 loop
      v_i := v_i; -- explicit no-op keeps this generator loop independent of line order
      v_product_id := v_product_ids[((v_i*2+v_j-2) % v_product_count)+1];
      select unit_price_minor into v_price from public.products where id=v_product_id;
      v_qty := case when (v_i+v_j) % 3=0 then 3 else 2 end;
      v_subtotal := v_subtotal + (v_price*v_qty)::bigint;
    end loop;
    v_tax := round(v_subtotal*v_tax_bps/10000.0)::bigint;
    v_total := v_subtotal + v_tax + 25000;
    insert into public.web_orders(
      organization_id,store_id,customer_id,order_number,status,currency,subtotal_minor,
      shipping_minor,discount_minor,tax_minor,total_minor,customer_snapshot,shipping_snapshot,
      idempotency_key,customer_uid,fulfillment_mode,delivery_status,payment_status,address_snapshot,delivery_fee_minor
    ) values(
      v_org,v_store,v_customer_id,'POP-'||v_short||'-'||lpad(v_i::text,5,'0'),v_status,'DZD',
      v_subtotal,25000,0,v_tax,v_total,
      jsonb_build_object('name',v_name,'phone',v_phone,'email',v_email,'payment_method','cash_on_delivery'),
      jsonb_build_object('method','delivery','label','Livraison démo'),
      'populate:'||v_batch::text||':order:'||v_i,null,'delivery',v_delivery,v_payment,
      jsonb_build_object('wilaya',v_wilayas[((v_i-1)%array_length(v_wilayas,1))+1],'commune','Centre-ville','address','Adresse fictive — démonstration'),
      25000
    ) returning id into v_order_id;
    v_order_ids := array_append(v_order_ids,v_order_id);

    for v_j in 1..2 loop
      v_product_id := v_product_ids[((v_i*2+v_j-2) % v_product_count)+1];
      select unit_price_minor into v_price from public.products where id=v_product_id;
      v_qty := case when (v_i+v_j) % 3=0 then 3 else 2 end;
      v_line_tax := round((v_price*v_qty)*v_tax_bps/10000.0)::bigint;
      insert into public.web_order_lines(
        organization_id,order_id,product_id,sku_snapshot,name_snapshot,quantity,
        unit_price_minor,tax_minor,line_total_minor
      )
      select v_org,v_order_id,p.id,p.sku,p.name,v_qty,v_price,v_line_tax,(v_price*v_qty)+v_line_tax
      from public.products p where p.id=v_product_id;
    end loop;
  end loop;

  -- Reconcile stock from the generated order lifecycle: delivered orders consume stock;
  -- active orders reserve it. All quantities remain non-negative.
  update public.stock_balances b
  set quantity_on_hand = b.quantity_on_hand - coalesce((
        select sum(l.quantity) from public.web_order_lines l
        join public.web_orders o on o.organization_id=l.organization_id and o.id=l.order_id
        where l.organization_id=v_org and l.product_id=b.product_id
          and o.id=any(v_order_ids) and o.delivery_status='delivered'
      ),0),
      quantity_reserved = coalesce((
        select sum(l.quantity) from public.web_order_lines l
        join public.web_orders o on o.organization_id=l.organization_id and o.id=l.order_id
        where l.organization_id=v_org and l.product_id=b.product_id
          and o.id=any(v_order_ids) and o.status in ('placed','accepted','preparing','ready_for_dispatch')
          and coalesce(o.delivery_status,'not_scheduled') not in ('delivered','returned_to_store')
      ),0)
  where b.organization_id=v_org and b.id=any(v_balance_ids);

  for v_i in 1..v_product_count loop
    v_product_id := v_product_ids[v_i];
    select coalesce(sum(l.quantity),0) into v_qty
    from public.web_order_lines l join public.web_orders o on o.organization_id=l.organization_id and o.id=l.order_id
    where l.organization_id=v_org and l.product_id=v_product_id
      and o.id=any(v_order_ids) and o.delivery_status='delivered';
    if v_qty>0 then
      insert into public.stock_movements(
        organization_id,warehouse_id,product_id,movement_type,quantity_delta,currency,
        source_type,source_id,idempotency_key,actor_uid,occurred_at
      ) values(
        v_org,v_warehouse,v_product_id,'demo_delivery',-v_qty,'DZD','demo_populate',v_batch,
        'populate:'||v_batch::text||':delivery:'||v_i,v_uid,now()
      ) returning id into v_movement_id;
      v_movement_ids := array_append(v_movement_ids,v_movement_id);
    end if;
  end loop;

  insert into public.demo_population_batches(
    id,organization_id,store_id,batch_key,created_by,status,counts,
    product_ids,category_ids,brand_ids,customer_ids,order_ids,stock_balance_ids,stock_movement_ids
  ) values(
    v_batch,v_org,v_store,v_key,v_uid,'active',
    jsonb_build_object('products',v_product_count,'categories',cardinality(v_category_ids),
      'brands',cardinality(v_brand_ids),'customers',v_customer_count,'orders',v_order_count,
      'active_orders',floor(v_order_count*0.75),'delivered_orders',v_order_count-floor(v_order_count*0.75)),
    v_product_ids,v_category_ids,v_brand_ids,v_customer_ids,v_order_ids,v_balance_ids,v_movement_ids
  );

  v_result := jsonb_build_object('batch_id',v_batch,'batch_key',v_key,'preset',v_preset,
    'counts',jsonb_build_object('products',v_product_count,'categories',cardinality(v_category_ids),
      'brands',cardinality(v_brand_ids),'customers',v_customer_count,'orders',v_order_count,
      'active_orders',floor(v_order_count*0.75),'delivered_orders',v_order_count-floor(v_order_count*0.75)),
    'stock_movements',cardinality(v_movement_ids),'transactional',true);
  insert into public.audit_logs(organization_id,store_id,actor_uid,action,entity_type,entity_id,after_data)
  values(v_org,v_store,v_uid,'demo.populate','demo_population_batch',v_batch,v_result);
  insert into public.mutation_receipts(organization_id,idempotency_key,payload_hash,entity_type,entity_id,result)
  values(v_org,v_key,v_hash,'demo_population_batch',v_batch,v_result);
  return v_result || jsonb_build_object('replayed',false);
end;
$$;

create or replace function public.pos_populate_demo_data(p_request jsonb)
returns jsonb
language sql
security invoker
set search_path = public, private, pg_temp
as $$ select private.pos_populate_demo_data_internal(p_request); $$;

revoke all on function private.pos_populate_demo_data_internal(jsonb) from public, anon;
grant execute on function private.pos_populate_demo_data_internal(jsonb) to authenticated;
revoke all on function public.pos_populate_demo_data(jsonb) from public, anon;
grant execute on function public.pos_populate_demo_data(jsonb) to authenticated;

create or replace function public.pos_list_demo_populations(p_organization_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if not private.has_org_role(p_organization_id,array['owner','admin']) then
    raise exception 'populate_permission_denied' using errcode='42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'batch_id',b.id,'batch_key',b.batch_key,'status',b.status,'counts',b.counts,
      'created_at',b.created_at,'cleaned_at',b.cleaned_at
    ) order by b.created_at desc)
    from public.demo_population_batches b where b.organization_id=p_organization_id
  ),'[]'::jsonb);
end;
$$;
revoke all on function public.pos_list_demo_populations(uuid) from public, anon;
grant execute on function public.pos_list_demo_populations(uuid) to authenticated;

create or replace function private.pos_cleanup_demo_population_internal(p_request jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_uid text := auth.uid()::text;
  v_org uuid := nullif(p_request->>'organization_id','')::uuid;
  v_batch uuid := nullif(p_request->>'batch_id','')::uuid;
  v_key text := nullif(trim(p_request->>'idempotency_key'),'');
  v_row public.demo_population_batches%rowtype;
  v_existing public.mutation_receipts%rowtype;
  v_hash text;
  v_order uuid;
  v_product uuid;
  v_deleted_orders integer := 0;
  v_deleted_products integer := 0;
  v_protected_products integer := 0;
  v_deleted_customers integer := 0;
  v_protected_customers integer := 0;
  v_deleted_categories integer := 0;
  v_deleted_brands integer := 0;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'authentication_required' using errcode='28000'; end if;
  if v_org is null or v_batch is null or v_key is null or length(v_key)<12 or length(v_key)>200 then
    raise exception 'invalid_populate_cleanup_request' using errcode='22023';
  end if;
  if not private.has_org_role(v_org,array['owner','admin']) then
    raise exception 'populate_permission_denied' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_org::text||':populate-cleanup:'||v_batch::text,19));
  select * into v_existing from public.mutation_receipts
  where organization_id=v_org and idempotency_key=v_key for update;
  v_hash := md5((p_request-'idempotency_key')::text);
  if found then
    if v_existing.payload_hash<>v_hash then raise exception 'idempotency_key_payload_conflict' using errcode='23505'; end if;
    return v_existing.result||jsonb_build_object('replayed',true);
  end if;
  select * into v_row from public.demo_population_batches
  where organization_id=v_org and id=v_batch for update;
  if not found then raise exception 'populate_batch_not_found' using errcode='P0002'; end if;
  if v_row.status='cleaned' then
    v_result:=jsonb_build_object('batch_id',v_batch,'status','cleaned','deleted_products',0,'protected_products',0);
  else
    -- Only remove generated orders with no later operational references.
    for v_order in select unnest(v_row.order_ids) loop
      if exists(select 1 from public.cod_collections c where c.organization_id=v_org and c.order_id=v_order)
        or exists(select 1 from public.returns r where r.organization_id=v_org and r.source_type='web_order' and r.source_id=v_order)
        or exists(select 1 from public.web_order_tracking_events e where e.organization_id=v_org and e.order_id=v_order)
        or exists(select 1 from public.order_status_history h where h.organization_id=v_org and h.order_id=v_order) then
        continue;
      end if;
      delete from public.web_order_lines where organization_id=v_org and order_id=v_order;
      delete from public.web_orders where organization_id=v_org and id=v_order;
      if found then v_deleted_orders:=v_deleted_orders+1; end if;
    end loop;

    foreach v_product in array v_row.product_ids loop
      if exists(select 1 from public.sale_lines x where x.organization_id=v_org and x.product_id=v_product)
        or exists(select 1 from public.web_order_lines x where x.organization_id=v_org and x.product_id=v_product)
        or exists(select 1 from public.purchase_order_lines x where x.organization_id=v_org and x.product_id=v_product)
        or exists(select 1 from public.stock_count_lines x where x.organization_id=v_org and x.product_id=v_product)
        or exists(select 1 from public.stock_reservations x where x.organization_id=v_org and x.product_id=v_product)
        or exists(select 1 from public.cart_lines x where x.organization_id=v_org and x.product_id=v_product)
        or exists(select 1 from public.pos_cart_drafts d where d.organization_id=v_org and exists(
          select 1 from jsonb_array_elements(d.items) it where it->>'product_id'=v_product::text))
        or exists(select 1 from public.stock_movements m where m.organization_id=v_org and m.product_id=v_product and not (m.id=any(v_row.stock_movement_ids)))
        or exists(select 1 from public.stock_balances b where b.organization_id=v_org and b.product_id=v_product and not (b.id=any(v_row.stock_balance_ids))) then
        v_protected_products:=v_protected_products+1;
        continue;
      end if;
      delete from public.stock_movements where organization_id=v_org and id=any(v_row.stock_movement_ids) and product_id=v_product;
      delete from public.stock_balances where organization_id=v_org and id=any(v_row.stock_balance_ids) and product_id=v_product;
      delete from public.product_barcodes where organization_id=v_org and product_id=v_product;
      delete from public.product_images where organization_id=v_org and product_id=v_product;
      delete from public.product_prices where organization_id=v_org and product_id=v_product;
      delete from public.products where organization_id=v_org and id=v_product and is_demo=true
        and metadata->>'demo_population_batch_id'=v_batch::text;
      if found then v_deleted_products:=v_deleted_products+1; end if;
    end loop;

    foreach v_product in array v_row.customer_ids loop
      if exists(select 1 from public.sales s where s.organization_id=v_org and s.customer_id=v_product)
        or exists(select 1 from public.web_orders o where o.organization_id=v_org and o.customer_id=v_product)
        or exists(select 1 from public.customer_addresses a where a.organization_id=v_org and a.customer_id=v_product) then
        v_protected_customers:=v_protected_customers+1;
      else
        delete from public.customers where organization_id=v_org and id=v_product
          and metadata->>'demo_population_batch_id'=v_batch::text;
        if found then v_deleted_customers:=v_deleted_customers+1; end if;
      end if;
    end loop;

    delete from public.categories c where c.organization_id=v_org and c.id=any(v_row.category_ids)
      and not exists(select 1 from public.products p where p.organization_id=v_org and p.category_id=c.id);
    get diagnostics v_deleted_categories=row_count;
    delete from public.brands b where b.organization_id=v_org and b.id=any(v_row.brand_ids)
      and not exists(select 1 from public.products p where p.organization_id=v_org and p.brand_id=b.id);
    get diagnostics v_deleted_brands=row_count;

    update public.demo_population_batches
    set status=case when v_deleted_products=cardinality(v_row.product_ids)
      and v_deleted_customers=cardinality(v_row.customer_ids)
      and v_deleted_orders=cardinality(v_row.order_ids) then 'cleaned' else 'partial' end,
      cleaned_at=case when v_deleted_products=cardinality(v_row.product_ids)
      and v_deleted_customers=cardinality(v_row.customer_ids)
      and v_deleted_orders=cardinality(v_row.order_ids) then now() else null end
    where id=v_batch and organization_id=v_org;

    v_result:=jsonb_build_object('batch_id',v_batch,'deleted_orders',v_deleted_orders,
      'deleted_products',v_deleted_products,'protected_products',v_protected_products,
      'deleted_customers',v_deleted_customers,'protected_customers',v_protected_customers,
      'deleted_categories',v_deleted_categories,'deleted_brands',v_deleted_brands,
      'status',(select status from public.demo_population_batches where id=v_batch));
  end if;
  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(v_org,v_uid,'demo.populate_cleanup','demo_population_batch',v_batch,v_result);
  insert into public.mutation_receipts(organization_id,idempotency_key,payload_hash,entity_type,entity_id,result)
  values(v_org,v_key,v_hash,'demo_population_cleanup',v_batch,v_result);
  return v_result||jsonb_build_object('replayed',false);
end;
$$;

create or replace function public.pos_cleanup_demo_population(p_request jsonb)
returns jsonb
language sql
security invoker
set search_path = public, private, pg_temp
as $$ select private.pos_cleanup_demo_population_internal(p_request); $$;
revoke all on function private.pos_cleanup_demo_population_internal(jsonb) from public, anon;
grant execute on function private.pos_cleanup_demo_population_internal(jsonb) to authenticated;
revoke all on function public.pos_cleanup_demo_population(jsonb) from public, anon;
grant execute on function public.pos_cleanup_demo_population(jsonb) to authenticated;

-- New Populate records may be published on a storefront for demonstration.
-- Legacy scraper products remain excluded because they have no batch marker.
create or replace function public.pos_get_public_storefront(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select jsonb_build_object(
    'organization', jsonb_build_object('id', o.id, 'name', o.name, 'slug', o.slug, 'currency', o.currency, 'country_code', o.country_code),
    'stores', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name), '[]'::jsonb) from public.stores s where s.organization_id = o.id and s.status = 'active' and s.deleted_at is null),
    'delivery_zones', (select coalesce(jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'country_code', z.country_code, 'regions', z.regions, 'price_minor', z.price_minor) order by z.name), '[]'::jsonb) from public.delivery_zones z where z.organization_id = o.id and z.is_active = true and z.country_code = o.country_code),
    'products', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'sku', p.sku, 'name', p.name, 'description', p.description, 'category', p.category, 'unit', p.unit,
      'unit_price_minor', p.unit_price_minor, 'tax_bps', p.tax_bps, 'track_stock', p.track_stock, 'allow_negative_stock', p.allow_negative_stock,
      'available_stock', coalesce((select sum(greatest(b.quantity_on_hand - b.quantity_reserved, 0)) from public.stock_balances b join public.warehouses w on w.organization_id = b.organization_id and w.id = b.warehouse_id where b.organization_id = o.id and b.product_id = p.id and w.status = 'active'), 0),
      'stock_by_store', coalesce((select jsonb_object_agg(sw.store_id::text, sw.store_qty) from (select w.store_id, sum(greatest(b.quantity_on_hand - b.quantity_reserved, 0)) as store_qty from public.stock_balances b join public.warehouses w on w.organization_id = b.organization_id and w.id = b.warehouse_id where b.organization_id = o.id and b.product_id = p.id and w.status = 'active' and w.store_id is not null group by w.store_id) sw), '{}'::jsonb),
      'active_order_qty', coalesce((select sum(wol.quantity) from public.web_order_lines wol join public.web_orders wo on wo.organization_id = wol.organization_id and wo.id = wol.order_id where wol.organization_id = o.id and wol.product_id = p.id and wo.status in ('placed', 'accepted', 'preparing', 'ready_for_dispatch') and coalesce(wo.delivery_status, 'not_scheduled') not in ('delivered', 'returned_to_store')), 0),
      'purchased_qty', (coalesce((select sum(sl.quantity) from public.sale_lines sl join public.sales s on s.organization_id = sl.organization_id and s.id = sl.sale_id where sl.organization_id = o.id and sl.product_id = p.id and s.status = 'completed'), 0) + coalesce((select sum(wol.quantity) from public.web_order_lines wol join public.web_orders wo on wo.organization_id = wol.organization_id and wo.id = wol.order_id where wol.organization_id = o.id and wol.product_id = p.id and wo.status not in ('cancelled', 'rejected') and (wo.status in ('completed', 'delivered') or wo.delivery_status = 'delivered')), 0)),
      'metadata', jsonb_strip_nulls(jsonb_build_object('image_url', p.metadata->>'image_url'))
    ) order by p.name), '[]'::jsonb) from public.products p where p.organization_id = o.id and p.is_public = true and p.is_active = true and (p.is_demo = false or p.metadata ? 'demo_population_batch_id') and p.deleted_at is null)
  )
  from public.organizations o where lower(o.slug) = lower(trim(p_slug)) and o.status = 'active' and o.deleted_at is null and o.public_storefront_enabled = true
    and exists (select 1 from public.stores s where s.organization_id = o.id and s.status = 'active' and s.deleted_at is null)
  limit 1
$function$;
