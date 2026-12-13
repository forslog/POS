-- Preserve both ISO offset spellings emitted by existing heartbeat clients (+00 and +00:00).
drop policy if exists keepalive_anon_insert on public.keepalive_pings;
create policy keepalive_anon_insert
on public.keepalive_pings
for insert to anon, authenticated
with check (
  id > 0
  and label ~ '^ping [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([+-][0-9]{2}(:[0-9]{2})?|Z)$'
  and note ~ '^mis à jour [0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([+-][0-9]{2}(:[0-9]{2})?|Z)$'
  and updated_at is not null
  and updated_at >= now() - interval '10 minutes'
  and updated_at <= now() + interval '2 minutes'
);
