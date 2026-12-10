-- Tablero (staff_get_event_command_center): un ingreso del escáner del PANEL
-- deja dos filas en checkin_scan_events. La vista previa del teléfono informa
-- 'ready' (evidence 'operator', con device_id: useCheckInWorkspace.js:1051) y
-- "Registrar" graba 'checked_in' del servidor (evidence 'server', sin
-- device_id: tickets.js:4254). El tablero suma las dos como ingresos y las
-- agrupa en dos puestos distintos. El assert dice lo que debe dar (1 ingreso,
-- 1 puesto); falla sin 20280121100000_command_center_counts_once.
-- Transacción con rollback.
--
--   docker cp supabase/tests/command_center_panel_double_count.sql supabase_db_PLU-Front:/tmp/t.sql
--   MSYS_NO_PATHCONV=1 docker exec supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/t.sql

begin;

do $flow$
declare
  v_event public.events;
  v_org uuid;
  v_result jsonb;
  v_admitted int;
  v_stations int;
begin
  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, rules)
  values ('test-panel-double-count', 'Evento de prueba', 'Sede', 'CABA', now() - interval '1 hour',
          now() + interval '8 hours', true, 'inscripcion_abierta', 'ARS', '{"ticketsEnabled": true}'::jsonb)
  returning * into v_event;
  v_org := coalesce(v_event.organization_id, '00000000-0000-4000-8000-000000000001'::uuid);

  -- Vista previa en el teléfono del panel: telemetría 'ready'.
  insert into public.checkin_scan_events (organization_id, event_id, outcome, kind, evidence, gate,
    actor_label, device_id, client_id, offline, scanned_at, metadata)
  values (v_org, v_event.id, 'ready', 'ticket', 'operator', 'Puerta 1',
    'Lucía · lucia@example.com', 'device-panel-1', gen_random_uuid(), false, now() - interval '2 seconds', '{}'::jsonb);
  -- "Registrar": el servidor graba el ingreso.
  insert into public.checkin_scan_events (organization_id, event_id, outcome, kind, evidence, gate,
    actor_label, offline, scanned_at, metadata)
  values (v_org, v_event.id, 'checked_in', 'ticket', 'server', 'Puerta 1',
    'Lucía · lucia@example.com', false, now(), '{}'::jsonb);

  v_result := public.staff_get_event_command_center('test-panel-double-count', 30);
  v_admitted := (v_result #>> '{attempts,admitted}')::int;
  select count(*) into v_stations from jsonb_array_elements(coalesce(v_result -> 'stations', '[]'::jsonb));
  raise notice 'ingresos=% puestos=% (%)', v_admitted, v_stations, v_result -> 'stations';
  if v_admitted <> 1 or v_stations <> 1 then
    raise exception 'FALLO: una persona por el panel cuenta % ingresos en % puestos', v_admitted, v_stations;
  end if;
end $flow$;

rollback;
