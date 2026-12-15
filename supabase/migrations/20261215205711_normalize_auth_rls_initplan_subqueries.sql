-- Keep auth identity lookups in initplans, outside per-row expression evaluation.
DO $migration$
DECLARE
  r record;
  v_using text;
  v_check text;
BEGIN
  FOR r IN
    SELECT schemaname, tablename, policyname, qual, with_check
    FROM pg_policies
    WHERE (schemaname, tablename, policyname) IN (
      ('public','admin_notifications','admin_notifications_select_scoped'),
      ('public','membership_requests','membership_requests_select_scoped'),
      ('public','membership_role_change_requests','membership_role_change_select_scoped'),
      ('public','organization_members','members_select_self_or_admin'),
      ('public','web_order_lines','web_order_lines_select_scoped'),
      ('public','web_order_tracking_events','web_order_tracking_events_scoped_read'),
      ('public','web_orders','web_orders_select_scoped'),
      ('public','web_orders','web_orders_update_scoped')
    )
  LOOP
    v_using := r.qual;
    v_check := r.with_check;

    IF v_using IS NOT NULL THEN
      v_using := replace(v_using, '( SELECT (auth.uid())::text AS uid)', '( SELECT auth.uid())::text');
      v_using := replace(v_using, '( SELECT (auth.jwt() ->> ''sub''::text))', '( SELECT auth.jwt()) ->> ''sub''::text');
    END IF;

    IF v_check IS NOT NULL THEN
      v_check := replace(v_check, '( SELECT (auth.uid())::text AS uid)', '( SELECT auth.uid())::text');
      v_check := replace(v_check, '( SELECT (auth.jwt() ->> ''sub''::text))', '( SELECT auth.jwt()) ->> ''sub''::text');
    END IF;

    IF v_using IS DISTINCT FROM r.qual OR v_check IS DISTINCT FROM r.with_check THEN
      EXECUTE format(
        'ALTER POLICY %I ON %I.%I USING (%s)%s',
        r.policyname, r.schemaname, r.tablename, v_using,
        CASE WHEN v_check IS NULL THEN '' ELSE format(' WITH CHECK (%s)', v_check) END
      );
    END IF;
  END LOOP;
END
$migration$;
