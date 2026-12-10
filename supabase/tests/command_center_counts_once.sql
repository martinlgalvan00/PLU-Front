-- Tablero e informe de escaneos (20280121100000): cada ingreso cuenta una vez,
-- el "No pasa" tiene su número, y "sin señal" es sólo lo que subió una cola.
-- Complementa command_center_panel_double_count.sql. Transacción con rollback.
--
--   docker cp supabase/tests/command_center_counts_once.sql supabase_db_PLU-Front:/tmp/t.sql
--   MSYS_NO_PATHCONV=1 docker exec supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/t.sql

begin;

do $flow$
declare
  v_event public.events;
  v_org uuid;
  v_center jsonb;
  v_report jsonb;
  v_stations jsonb;
  v_fingerprint text := md5('qr-de-prueba');
begin
  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, rules)
  values ('test-command-center-once', 'Evento de prueba', 'Sede', 'CABA', now() - interval '1 hour',
          now() + interval '8 hours', true, 'inscripcion_abierta', 'ARS', '{"ticketsEnabled": true}'::jsonb)
  returning * into v_event;
  v_org := coalesce(v_event.organization_id, '00000000-0000-4000-8000-000000000001'::uuid);

  insert into public.checkin_scan_events (organization_id, event_id, outcome, kind, evidence, gate,
    actor_label, device_id, client_id, offline, error_code, qr_fingerprint, scanned_at, metadata)
  values
    -- Mesa del panel: vista previa + ingreso del mismo QR (una persona).
    (v_org, v_event.id, 'ready', 'ticket', 'operator', 'Puerta 1', 'Lucía', 'device-panel-1',
      gen_random_uuid(), false, null, v_fingerprint, now() - interval '3 seconds', '{}'::jsonb),
    (v_org, v_event.id, 'checked_in', 'ticket', 'server', 'Puerta 1', 'Lucía', null,
      null, false, null, v_fingerprint, now() - interval '2 seconds', '{}'::jsonb),
    -- Puesto de Seguridad: un ingreso en vivo y uno de su cola (mismo teléfono).
    (v_org, v_event.id, 'checked_in', 'ticket', 'server', 'Puerta 2', 'Pedro', null,
      null, false, null, null, now() - interval '50 seconds', '{}'::jsonb),
    (v_org, v_event.id, 'checked_in', 'ticket', 'server', 'Puerta 2', 'Pedro', 'station:tel-1',
      gen_random_uuid(), true, null, null, now() - interval '40 seconds', '{}'::jsonb),
    -- La cola subió uno que el servidor rechazó: conflicto real.
    (v_org, v_event.id, 'already_used', 'ticket', 'server', 'Puerta 2', 'Pedro', 'station:tel-1',
      gen_random_uuid(), true, 'PLU06', null, now() - interval '30 seconds', '{}'::jsonb),
    -- Veredicto local de la mesa sin señal: no es un sync, no es conflicto.
    (v_org, v_event.id, 'already_used', 'ticket', 'operator', 'Puerta 1', 'Lucía', 'device-panel-1',
      gen_random_uuid(), true, null, null, now() - interval '20 seconds', '{}'::jsonb),
    -- "No pasa", en la forma nueva y en la vieja (base sin 20280108).
    (v_org, v_event.id, 'denied_by_staff', 'ticket', 'server', 'Puerta 2', 'Pedro', null,
      null, false, null, null, now() - interval '10 seconds', '{}'::jsonb),
    (v_org, v_event.id, 'invalid', 'ticket', 'server', 'Puerta 2', 'Pedro', null,
      null, false, 'denied_by_staff', null, now() - interval '9 seconds', '{}'::jsonb),
    -- Un QR que no existe.
    (v_org, v_event.id, 'not_found', 'ticket', 'server', 'Puerta 2', 'Pedro', null,
      null, false, null, null, now() - interval '8 seconds', '{}'::jsonb),
    -- Un inválido sin código de error: con `error_code` NULL la condición del
    -- "No pasa" daba NULL y el filtro lo descartaba (inválidos en 0).
    (v_org, v_event.id, 'invalid', 'ticket', 'server', 'Puerta 2', 'Pedro', null,
      null, false, null, null, now() - interval '7 seconds', '{}'::jsonb);

  v_center := public.staff_get_event_command_center('test-command-center-once', 30);
  raise notice 'tablero: %', v_center -> 'attempts';
  if (v_center #>> '{attempts,admitted}')::int <> 3 then
    raise exception 'FALLO: admitidos % (esperado 3: mesa 1 + puesto 2)', v_center #>> '{attempts,admitted}';
  end if;
  if (v_center #>> '{attempts,previewed}')::int <> 1 then
    raise exception 'FALLO: vistas previas %', v_center #>> '{attempts,previewed}';
  end if;
  if (v_center #>> '{attempts,deniedByStaff}')::int <> 2 then
    raise exception 'FALLO: "No pasa" % (esperado 2)', v_center #>> '{attempts,deniedByStaff}';
  end if;
  if (v_center #>> '{attempts,invalid}')::int <> 2 then
    raise exception 'FALLO: inválidos % (esperado 2: el inexistente y el que no trae código, sin el "No pasa" viejo)', v_center #>> '{attempts,invalid}';
  end if;
  if (v_center #>> '{attempts,offline}')::int <> 1 or (v_center #>> '{attempts,rejectedOffline}')::int <> 1 then
    raise exception 'FALLO: sin señal % / conflictos % (esperado 1 / 1)',
      v_center #>> '{attempts,offline}', v_center #>> '{attempts,rejectedOffline}';
  end if;

  v_stations := coalesce(v_center -> 'stations', '[]'::jsonb);
  if jsonb_array_length(v_stations) <> 2 then
    raise exception 'FALLO: % puestos (esperado 2: Lucía y Pedro): %', jsonb_array_length(v_stations), v_stations;
  end if;
  if (select sum((s ->> 'admittedToday')::int) from jsonb_array_elements(v_stations) s) <> 3 then
    raise exception 'FALLO: los puestos suman otra cantidad de ingresos: %', v_stations;
  end if;

  v_report := public.staff_get_event_scan_error_report('test-command-center-once', now() - interval '1 hour', now() + interval '1 hour', 50);
  raise notice 'informe: %', v_report -> 'summary';
  if (v_report #>> '{summary,admitted}')::int <> 3 or (v_report #>> '{summary,previewed}')::int <> 1 then
    raise exception 'FALLO: el informe cuenta % admitidos y % vistas previas',
      v_report #>> '{summary,admitted}', v_report #>> '{summary,previewed}';
  end if;
  if jsonb_array_length(v_report -> 'repeated') <> 0 then
    raise exception 'FALLO: un ingreso por la mesa sale como QR repetido: %', v_report -> 'repeated';
  end if;
end $flow$;

rollback;
