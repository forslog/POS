-- Extend transactional Populate with suppliers and received purchase orders.
-- Purchase receipts add stock through the append-only ledger; cleanup deactivates suppliers
-- and archives products while retaining purchase/receipt and stock audit history.
alter table public.demo_population_batches
  add column if not exists supplier_ids uuid[] not null default '{}',
  add column if not exists purchase_order_ids uuid[] not null default '{}',
  add column if not exists goods_receipt_ids uuid[] not null default '{}';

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
  v_supplier_ids uuid[] := '{}';
  v_purchase_order_ids uuid[] := '{}';
  v_goods_receipt_ids uuid[] := '{}';
  v_supplier_id uuid;
  v_purchase_order_id uuid;
  v_receipt_id uuid;
  v_supplier_count integer := 3;
  v_received_qty numeric;
  v_po_subtotal bigint;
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
    {"sku":"ROBINET-003","name":"Robinet cuisine orientable","category":"Robinetterie","brand":"HydroPlus","price":465000,"cost":298000,"stock":24,"unit":"pièce","description":"Robinet de cuisine orientable avec bec haut."},
    {"sku":"ROBINET-004","name":"Mélangeur mural double commande","category":"Robinetterie","brand":"HydroPlus","price":315000,"cost":205000,"stock":20,"unit":"pièce","description":"Mélangeur mural pour lavabo ou évier."},
    {"sku":"RACCORD-001","name":"Coude PVC pression 20 mm","category":"Raccords PVC","brand":"PipeTech","price":8500,"cost":4200,"stock":120,"unit":"pièce","description":"Coude PVC pression 90 degrés, diamètre 20 mm."},
    {"sku":"RACCORD-002","name":"Té PVC pression 25 mm","category":"Raccords PVC","brand":"PipeTech","price":12500,"cost":6800,"stock":95,"unit":"pièce","description":"Raccord en T PVC pression, diamètre 25 mm."},
    {"sku":"RACCORD-003","name":"Manchon PVC 32 mm","category":"Raccords PVC","brand":"PipeTech","price":6500,"cost":3200,"stock":140,"unit":"pièce","description":"Manchon de raccordement PVC, diamètre 32 mm."},
    {"sku":"RACCORD-004","name":"Réduction PVC 40/32 mm","category":"Raccords PVC","brand":"PipeTech","price":9500,"cost":5100,"stock":85,"unit":"pièce","description":"Réduction PVC pour évacuation 40 vers 32 mm."},
    {"sku":"TUBE-001","name":"Tube multicouche 16 mm — 50 m","category":"Tubes & flexibles","brand":"ThermoLine","price":785000,"cost":590000,"stock":14,"unit":"rouleau","description":"Tube multicouche pour alimentation sanitaire, couronne de 50 mètres."},
    {"sku":"TUBE-002","name":"Tube PER bleu 16 mm","category":"Tubes & flexibles","brand":"ThermoLine","price":18500,"cost":11200,"stock":110,"unit":"mètre","description":"Tube PER bleu pour réseau du réseau froide."},
    {"sku":"TUBE-003","name":"Flexible sanitaire inox 40 cm","category":"Tubes & flexibles","brand":"AquaPro","price":14500,"cost":7900,"stock":75,"unit":"pièce","description":"Flexible inox tressé pour raccordement sanitaire."},
    {"sku":"TUBE-004","name":"Flexible douche 1,5 m","category":"Tubes & flexibles","brand":"AquaPro","price":22500,"cost":12800,"stock":60,"unit":"pièce","description":"Flexible de douche renforcé, longueur 1,5 m."},
    {"sku":"VANNE-001","name":"Vanne à bille laiton 1/2 pouce","category":"Vannes & clapets","brand":"HydroPlus","price":28500,"cost":17400,"stock":58,"unit":"pièce","description":"Vanne de coupure à bille en laiton, raccord 1/2 pouce."},
    {"sku":"VANNE-002","name":"Vanne à bille laiton 3/4 pouce","category":"Vannes & clapets","brand":"HydroPlus","price":39500,"cost":24800,"stock":42,"unit":"pièce","description":"Vanne de coupure à bille en laiton, raccord 3/4 pouce."},
    {"sku":"VANNE-003","name":"Clapet anti-retour 1 pouce","category":"Vannes & clapets","brand":"PipeTech","price":68500,"cost":43200,"stock":25,"unit":"pièce","description":"Clapet anti-retour pour réseau du réseau."},
    {"sku":"VANNE-004","name":"Robinet flotteur universel","category":"Vannes & clapets","brand":"HydroPlus","price":32500,"cost":19800,"stock":38,"unit":"pièce","description":"Robinet flotteur pour mécanisme de chasse."},
    {"sku":"SDB-001","name":"Pommeau de douche 3 jets","category":"Salle de bain","brand":"AquaPro","price":29500,"cost":16500,"stock":48,"unit":"pièce","description":"Pommeau de douche à trois modes de jet."},
    {"sku":"SDB-002","name":"Kit douchette hygiénique","category":"Salle de bain","brand":"AquaPro","price":42500,"cost":26500,"stock":36,"unit":"kit","description":"Kit douchette avec flexible et support mural."},
    {"sku":"SDB-003","name":"Siphon lavabo réglable","category":"Salle de bain","brand":"PipeTech","price":18500,"cost":9800,"stock":55,"unit":"pièce","description":"Siphon réglable pour lavabo, sortie standard."},
    {"sku":"SDB-004","name":"Mécanisme chasse double débit","category":"Salle de bain","brand":"ThermoLine","price":56500,"cost":36500,"stock":28,"unit":"pièce","description":"Mécanisme de chasse du réseau double débit."},
    {"sku":"CHAUFFE-001","name":"Chauffe-eau électrique 50 L","category":"Chauffe-eau","brand":"ThermoLine","price":1890000,"cost":1510000,"stock":8,"unit":"pièce","description":"Chauffe-eau électrique à accumulation, capacité 50 litres."},
    {"sku":"CHAUFFE-002","name":"Groupe de sécurité chauffe-eau","category":"Chauffe-eau","brand":"HydroPlus","price":48500,"cost":31200,"stock":22,"unit":"pièce","description":"Groupe de sécurité pour chauffe-eau à accumulation."},
    {"sku":"EVAC-001","name":"Tube évacuation PVC  Ø40 — 2 m","category":"Évacuation","brand":"PipeTech","price":22500,"cost":14200,"stock":65,"unit":"barre","description":"Tube PVC pour évacuation, diamètre 40 mm, longueur 2 mètres."},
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

  -- Suppliers are synthetic and explicitly tagged through batch membership.
  for v_i in 1..v_supplier_count loop
    insert into public.suppliers(
      organization_id,name,code,email,phone,tax_number,address,notes,is_active
    ) values (
      v_org,
      (array['Hydro Distribution Démo','Sanitaire Oran Démo','Pro Réseaux Démo'])[v_i],
      'POP-'||v_short||'-SUP-'||lpad(v_i::text,2,'0'),
      'supplier.'||lower(v_short)||'.'||v_i||'@example.invalid',
      '041000'||lpad((100+v_i)::text,3,'0'),
      'DEMO-'||v_short||'-'||v_i,
      jsonb_build_object('wilaya',(array['Oran','Mostaganem','Aïn Témouchent'])[v_i],'country','DZ'),
      'Fournisseur fictif créé par Populate. Données non contractuelles.',
      true
    ) returning id into v_supplier_id;
    v_supplier_ids:=array_append(v_supplier_ids,v_supplier_id);
  end loop;

  -- Three received purchase orders. Every line, receipt and stock movement
  -- is created in the same transaction as the rest of the demo batch.
  for v_i in 1..v_supplier_count loop
    v_supplier_id:=v_supplier_ids[v_i];
    v_purchase_order_id:=gen_random_uuid();
    v_po_subtotal:=0;
    insert into public.purchase_orders(
      id,organization_id,store_id,warehouse_id,supplier_id,order_number,status,currency,
      subtotal_minor,tax_minor,total_minor,ordered_at,expected_at,created_by
    ) values (
      v_purchase_order_id,v_org,v_store,v_warehouse,v_supplier_id,
      'POP-'||v_short||'-PO-'||lpad(v_i::text,3,'0'),'received','DZD',
      0,0,0,now()-make_interval(days=>v_i*4),now()-make_interval(days=>v_i*2),v_uid
    );
    v_purchase_order_ids:=array_append(v_purchase_order_ids,v_purchase_order_id);

    for v_j in 1..4 loop
      v_product_id:=v_product_ids[((v_i-1)*4+v_j-1) % v_product_count + 1];
      select cost_price_minor into v_cost from public.products
      where organization_id=v_org and id=v_product_id;
      v_received_qty:=case when v_j=1 then 8 else 12 end;
      v_po_subtotal:=v_po_subtotal+(v_cost*v_received_qty)::bigint;
      insert into public.purchase_order_lines(
        organization_id,purchase_order_id,product_id,description_snapshot,sku_snapshot,
        quantity_ordered,quantity_received,unit_cost_minor,tax_rate
      )
      select v_org,v_purchase_order_id,p.id,p.name,p.sku,v_received_qty,v_received_qty,v_cost,v_tax_bps/10000.0
      from public.products p where p.organization_id=v_org and p.id=v_product_id;
    end loop;

    insert into public.goods_receipts(
      organization_id,purchase_order_id,warehouse_id,receipt_number,status,received_by,received_at
    ) values (
      v_org,v_purchase_order_id,v_warehouse,'POP-'||v_short||'-GR-'||lpad(v_i::text,3,'0'),
      'posted',v_uid,now()-make_interval(days=>v_i)
    ) returning id into v_receipt_id;
    v_goods_receipt_ids:=array_append(v_goods_receipt_ids,v_receipt_id);

    update public.purchase_orders
    set subtotal_minor=v_po_subtotal,
        tax_minor=round(v_po_subtotal*v_tax_bps/10000.0)::bigint,
        total_minor=v_po_subtotal+round(v_po_subtotal*v_tax_bps/10000.0)::bigint
    where organization_id=v_org and id=v_purchase_order_id;

    for v_j in 1..4 loop
      v_product_id:=v_product_ids[((v_i-1)*4+v_j-1) % v_product_count + 1];
      select l.quantity_ordered,p.cost_price_minor into v_received_qty,v_cost
      from public.purchase_order_lines l
      join public.products p on p.organization_id=l.organization_id and p.id=l.product_id
      where l.organization_id=v_org and l.purchase_order_id=v_purchase_order_id and l.product_id=v_product_id;
      update public.stock_balances
      set quantity_on_hand=quantity_on_hand+v_received_qty,updated_at=now()
      where organization_id=v_org and warehouse_id=v_warehouse and product_id=v_product_id and variant_id is null;
      insert into public.stock_movements(
        organization_id,warehouse_id,product_id,movement_type,quantity_delta,unit_cost_minor,
        currency,source_type,source_id,idempotency_key,actor_uid,occurred_at
      ) values (
        v_org,v_warehouse,v_product_id,'purchase_receipt',v_received_qty,v_cost,
        'DZD','demo_purchase_receipt',v_receipt_id,
        'populate:'||v_batch::text||':purchase:'||v_i||':'||v_j,v_uid,now()-make_interval(days=>v_i)
      ) returning id into v_movement_id;
      v_movement_ids:=array_append(v_movement_ids,v_movement_id);
    end loop;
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
      'populate:'||v_batch::text||':order:'||v_i,null,'home_delivery',v_delivery,v_payment,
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
    product_ids,category_ids,brand_ids,customer_ids,order_ids,stock_balance_ids,stock_movement_ids,
    supplier_ids,purchase_order_ids,goods_receipt_ids
  ) values(
    v_batch,v_org,v_store,v_key,v_uid,'active',
    jsonb_build_object('products',v_product_count,'categories',cardinality(v_category_ids),
      'brands',cardinality(v_brand_ids),'suppliers',cardinality(v_supplier_ids),'purchase_orders',cardinality(v_purchase_order_ids),
      'goods_receipts',cardinality(v_goods_receipt_ids),'customers',v_customer_count,'orders',v_order_count,
      'active_orders',floor(v_order_count*0.75),'delivered_orders',v_order_count-floor(v_order_count*0.75)),
    v_product_ids,v_category_ids,v_brand_ids,v_customer_ids,v_order_ids,v_balance_ids,v_movement_ids,
    v_supplier_ids,v_purchase_order_ids,v_goods_receipt_ids
  );

  v_result := jsonb_build_object('batch_id',v_batch,'batch_key',v_key,'preset',v_preset,
    'counts',jsonb_build_object('products',v_product_count,'categories',cardinality(v_category_ids),
      'brands',cardinality(v_brand_ids),'suppliers',cardinality(v_supplier_ids),'purchase_orders',cardinality(v_purchase_order_ids),
      'goods_receipts',cardinality(v_goods_receipt_ids),'customers',v_customer_count,'orders',v_order_count,
      'active_orders',floor(v_order_count*0.75),'delivered_orders',v_order_count-floor(v_order_count*0.75)),
    'stock_movements',cardinality(v_movement_ids),'transactional',true);
  insert into public.audit_logs(organization_id,store_id,actor_uid,action,entity_type,entity_id,after_data)
  values(v_org,v_store,v_uid,'demo.populate','demo_population_batch',v_batch,v_result);
  insert into public.mutation_receipts(organization_id,idempotency_key,payload_hash,entity_type,entity_id,result)
  values(v_org,v_key,v_hash,'demo_population_batch',v_batch,v_result);
  return v_result || jsonb_build_object('replayed',false);
end;
$$;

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
  v_purchase_order uuid;
  v_remaining_suppliers integer := 0;
  v_qty numeric;
  v_deleted_orders integer := 0;
  v_archived_products integer := 0;
  v_protected_products integer := 0;
  v_deleted_customers integer := 0;
  v_protected_customers integer := 0;
  v_archived_categories integer := 0;
  v_remaining_products integer := 0;
  v_remaining_customers integer := 0;
  v_remaining_orders integer := 0;
  v_cleanup_movement_id uuid;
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
    v_result:=jsonb_build_object('batch_id',v_batch,'status','cleaned','archived_products',0,'protected_products',0);
  else
    -- A newly inserted order has one system-generated "order_placed" event.
    -- Any subsequent event, COD collection, return, or status history protects it.
    for v_order in select unnest(v_row.order_ids) loop
      if exists(select 1 from public.cod_collections c where c.organization_id=v_org and c.order_id=v_order)
        or exists(select 1 from public.returns r where r.organization_id=v_org and r.source_type='web_order' and r.source_id=v_order)
        or exists(select 1 from public.web_order_tracking_events e where e.organization_id=v_org and e.order_id=v_order
          and (e.event_type<>'order_placed' or e.actor_uid is distinct from v_row.created_by))
        or exists(select 1 from public.order_status_history h where h.organization_id=v_org and h.order_id=v_order)
        or exists(select 1 from public.web_order_lines l where l.organization_id=v_org and l.order_id=v_order and l.product_id is not null and (
          exists(select 1 from public.sale_lines x where x.organization_id=v_org and x.product_id=l.product_id)
          or exists(select 1 from public.purchase_order_lines x where x.organization_id=v_org and x.product_id=l.product_id and not (x.purchase_order_id=any(v_row.purchase_order_ids)))
          or exists(select 1 from public.stock_count_lines x where x.organization_id=v_org and x.product_id=l.product_id)
          or exists(select 1 from public.stock_reservations x where x.organization_id=v_org and x.product_id=l.product_id)
          or exists(select 1 from public.cart_lines x where x.organization_id=v_org and x.product_id=l.product_id)
          or exists(select 1 from public.stock_movements m where m.organization_id=v_org and m.product_id=l.product_id and not (m.id=any(v_row.stock_movement_ids)))
          or exists(select 1 from public.stock_balances b where b.organization_id=v_org and b.product_id=l.product_id and not (b.id=any(v_row.stock_balance_ids))))) then
        continue;
      end if;
      delete from public.web_order_tracking_events where organization_id=v_org and order_id=v_order;
      delete from public.web_order_lines where organization_id=v_org and order_id=v_order;
      delete from public.web_orders where organization_id=v_org and id=v_order;
      if found then v_deleted_orders:=v_deleted_orders+1; end if;
    end loop;

    -- Preserve received purchase documents and immutable receipt ledger as audit history.
    -- Disable only suppliers that have no purchase order outside this Populate batch.
    update public.suppliers s
    set is_active=false,notes=concat_ws(E'\\n',nullif(s.notes,''),'Désactivé après nettoyage du lot Populate.')
    where s.organization_id=v_org and s.id=any(v_row.supplier_ids)
      and not exists(select 1 from public.purchase_orders po
        where po.organization_id=v_org and po.supplier_id=s.id
          and not (po.id=any(v_row.purchase_order_ids)));

    foreach v_product in array v_row.product_ids loop
      if exists(select 1 from public.products p where p.organization_id=v_org and p.id=v_product
        and p.metadata ? 'demo_population_cleaned_at') then
        continue;
      end if;
      if exists(select 1 from public.sale_lines x where x.organization_id=v_org and x.product_id=v_product)
        or exists(select 1 from public.web_order_lines x where x.organization_id=v_org and x.product_id=v_product)
        or exists(select 1 from public.purchase_order_lines x where x.organization_id=v_org and x.product_id=v_product and not (x.purchase_order_id=any(v_row.purchase_order_ids)))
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

      -- Ledger rows are append-only and must never be deleted. Compensate the demo
      -- balance, then archive/unpublish the product while preserving its ledger history.
      select coalesce(sum(quantity_on_hand),0) into v_qty
      from public.stock_balances
      where organization_id=v_org and id=any(v_row.stock_balance_ids) and product_id=v_product;
      if v_qty<>0 then
        insert into public.stock_movements(
          organization_id,warehouse_id,product_id,movement_type,quantity_delta,unit_cost_minor,
          currency,source_type,source_id,idempotency_key,actor_uid,occurred_at
        )
        select v_org,b.warehouse_id,v_product,'demo_cleanup',-v_qty,null,'DZD','demo_populate_cleanup',
          v_batch,'populate-cleanup:'||v_batch::text||':'||v_product::text,v_uid,now()
        from public.stock_balances b
        where b.organization_id=v_org and b.id=any(v_row.stock_balance_ids) and b.product_id=v_product
        returning id into v_cleanup_movement_id;
      end if;
      update public.stock_balances
      set quantity_on_hand=0,quantity_reserved=0
      where organization_id=v_org and id=any(v_row.stock_balance_ids) and product_id=v_product;
      update public.products
      set is_active=false,is_public=false,track_stock=false,deleted_at=coalesce(deleted_at,now()),
          metadata=metadata||jsonb_build_object('demo_population_cleaned_at',now())
      where organization_id=v_org and id=v_product and is_demo=true
        and metadata->>'demo_population_batch_id'=v_batch::text;
      if found then v_archived_products:=v_archived_products+1; end if;
    end loop;

    select count(*) into v_archived_products
    from public.products p
    where p.organization_id=v_org and p.id=any(v_row.product_ids)
      and p.metadata ? 'demo_population_cleaned_at';

    foreach v_product in array v_row.customer_ids loop
      if exists(select 1 from public.sales s where s.organization_id=v_org and s.customer_id=v_product)
        or exists(select 1 from public.web_orders o where o.organization_id=v_org and o.customer_id=v_product)
        or exists(select 1 from public.customer_addresses a where a.organization_id=v_org and a.customer_id=v_product)
        or exists(select 1 from public.carts c where c.organization_id=v_org and c.customer_id=v_product) then
        v_protected_customers:=v_protected_customers+1;
      else
        delete from public.customers where organization_id=v_org and id=v_product
          and metadata->>'demo_population_batch_id'=v_batch::text;
        if found then v_deleted_customers:=v_deleted_customers+1; end if;
      end if;
    end loop;

    update public.categories c set is_active=false
    where c.organization_id=v_org and c.id=any(v_row.category_ids)
      and not exists(select 1 from public.products p where p.organization_id=v_org and p.category_id=c.id and p.is_active=true);
    get diagnostics v_archived_categories=row_count;

    select count(*) into v_remaining_products from public.products p
      where p.organization_id=v_org and p.id=any(v_row.product_ids)
        and not (p.metadata ? 'demo_population_cleaned_at');
    select count(*) into v_remaining_customers from public.customers c
      where c.organization_id=v_org and c.id=any(v_row.customer_ids);
    select count(*) into v_remaining_orders from public.web_orders o
      where o.organization_id=v_org and o.id=any(v_row.order_ids);
    select count(*) into v_remaining_suppliers from public.suppliers s
      where s.organization_id=v_org and s.id=any(v_row.supplier_ids) and s.is_active=true;

    update public.demo_population_batches
    set status=case when v_remaining_products=0 and v_remaining_customers=0 and v_remaining_orders=0 and v_remaining_suppliers=0 then 'cleaned' else 'partial' end,
      cleaned_at=case when v_remaining_products=0 and v_remaining_customers=0 and v_remaining_orders=0 and v_remaining_suppliers=0 then now() else null end
    where id=v_batch and organization_id=v_org;

    v_result:=jsonb_build_object('batch_id',v_batch,'deleted_orders',v_deleted_orders,
      'archived_products',v_archived_products,'protected_products',v_protected_products,
      'deleted_customers',v_deleted_customers,'protected_customers',v_protected_customers,
      'archived_categories',v_archived_categories,
      'status',(select status from public.demo_population_batches where id=v_batch),
      'ledger_preserved',true,'deactivated_suppliers',cardinality(v_row.supplier_ids)-v_remaining_suppliers,
      'preserved_purchase_orders',cardinality(v_row.purchase_order_ids),'preserved_goods_receipts',cardinality(v_row.goods_receipt_ids));
  end if;
  insert into public.audit_logs(organization_id,actor_uid,action,entity_type,entity_id,after_data)
  values(v_org,v_uid,'demo.populate_cleanup','demo_population_batch',v_batch,v_result);
  insert into public.mutation_receipts(organization_id,idempotency_key,payload_hash,entity_type,entity_id,result)
  values(v_org,v_key,v_hash,'demo_population_cleanup',v_batch,v_result);
  return v_result||jsonb_build_object('replayed',false);
end;
$$;

revoke all on function private.pos_populate_demo_data_internal(jsonb) from public, anon;
grant execute on function private.pos_populate_demo_data_internal(jsonb) to authenticated;
revoke all on function private.pos_cleanup_demo_population_internal(jsonb) from public, anon;
grant execute on function private.pos_cleanup_demo_population_internal(jsonb) to authenticated;
