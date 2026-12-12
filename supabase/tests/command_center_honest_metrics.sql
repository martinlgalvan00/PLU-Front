-- Tablero e informe con números honestos (20280128150000). Transacción con rollback.
--   1. Un ingreso sin señal hecho hace 20 min y sincronizado ahora cae en el
--      minuto en que se escaneó, no en el del sync; el ingreso en vivo, en el
--      suyo. "Por puerta" sigue contando `check_ins` del día.
--   2. Un puesto con vista previa + ingreso cuenta 1 escaneo, no 2, y su
--      "sin señal" es sólo lo que la cola subió y el servidor admitió.
--   3. "Competidores esperados hoy" cuenta sólo a los confirmados de hoy.
--   4. El informe no suma la vista previa y parte cada hora en admitidos y
--      rechazados.
--
--   MSYS_NO_PATHCONV=1 docker exec -i supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/command_center_honest_metrics.sql

begin;

do $flow$
declare
  v_event public.events;
  v_org uuid;
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_day_today uuid;
  v_day_tomorrow uuid;
  v_a uuid; v_b uuid; v_c uuid;
  r_a uuid; r_b uuid;
  v_center jsonb;
  v_report jsonb;
  v_station jsonb;
  v_offline_minute timestamptz := date_trunc('minute', now() - interval '20 minutes');
  v_bucket int;
  v_now_bucket int;
  v_hours jsonb;
begin
  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, rules)
  values ('test-command-center-honest', 'Evento de prueba', 'Sede', 'CABA', now() - interval '1 hour',
          now() + interval '30 hours', true, 'inscripcion_abierta', 'ARS', '{"ticketsEnabled": true}'::jsonb)
  returning * into v_event;
  v_org := coalesce(v_event.organization_id, '00000000-0000-4000-8000-000000000001'::uuid);

  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 0, 'Día 1', v_today) returning id into v_day_today;
  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 1, 'Día 2', v_today + 1) returning id into v_day_tomorrow;

  insert into public.athletes (full_name, email, document_id) values
    ('Ana Hoy', 'honest-ana@example.test', '30999401') returning id into v_a;
  insert into public.athletes (full_name, email, document_id) values
    ('Beto Mañana', 'honest-beto@example.test', '30999402') returning id into v_b;
  insert into public.athletes (full_name, email, document_id) values
    ('Caro Baja', 'honest-caro@example.test', '30999403') returning id into v_c;
  insert into public.event_registrations (event_id, athlete_id, division, category, status, event_day_id)
    values (v_event.id, v_a, 'Open', 'Raw', 'confirmada', v_day_today) returning id into r_a;
  insert into public.event_registrations (event_id, athlete_id, division, category, status, event_day_id)
    values (v_event.id, v_b, 'Open', 'Raw', 'confirmada', v_day_tomorrow) returning id into r_b;
  insert into public.event_registrations (event_id, athlete_id, division, category, status, event_day_id)
    values (v_event.id, v_c, 'Open', 'Raw', 'cancelada', v_day_today);

  -- Ana entró sin señal hace 20 min y su cola sincronizó AHORA: `check_ins`
  -- guarda la hora del sync; el rastro del sync, la del escaneo.
  insert into public.check_ins (event_id, attendee_kind, registration_id, gate, scanned_at)
    values (v_event.id, 'athlete', r_a, 'Puerta 1', now());
  insert into public.checkin_scan_events (organization_id, event_id, outcome, kind, evidence, gate,
    actor_label, device_id, client_id, offline, registration_id, scanned_at, recorded_at, metadata)
    values (v_org, v_event.id, 'checked_in', 'registration', 'server', 'Puerta 1', 'Lucía', 'station:tel-9',
      gen_random_uuid(), true, r_a, v_offline_minute + interval '10 seconds', now(), '{}'::jsonb);
  -- Beto entró en vivo recién.
  insert into public.check_ins (event_id, attendee_kind, registration_id, gate, scanned_at)
    values (v_event.id, 'athlete', r_b, 'Puerta 2', now());

  insert into public.checkin_scan_events (organization_id, event_id, outcome, kind, evidence, gate,
    actor_label, device_id, client_id, offline, error_code, qr_fingerprint, scanned_at, recorded_at, metadata)
  values
    -- Teléfono de Pedro: vista previa + ingreso del servidor (una persona).
    (v_org, v_event.id, 'ready', 'ticket', 'operator', 'Puerta 1', 'Pedro', 'device-1',
      gen_random_uuid(), false, null, md5('p1'), now() - interval '3 seconds', now(), '{}'::jsonb),
    (v_org, v_event.id, 'checked_in', 'ticket', 'server', 'Puerta 1', 'Pedro', null,
      null, false, null, md5('p1'), now() - interval '2 seconds', now(), '{}'::jsonb),
    -- Teléfono de Pedro sin señal hace 20 min: veredicto local + lo que subió la cola.
    (v_org, v_event.id, 'ready', 'ticket', 'operator', 'Puerta 1', 'Pedro', 'device-1',
      gen_random_uuid(), true, null, md5('p2'), v_offline_minute + interval '5 seconds', now(), '{}'::jsonb),
    (v_org, v_event.id, 'checked_in', 'ticket', 'server', 'Puerta 1', 'Pedro', 'station:tel-1',
      gen_random_uuid(), true, null, md5('p2'), v_offline_minute + interval '6 seconds', now(), '{}'::jsonb),
    -- Un rechazo de Pedro (cuenta como escaneo, no como ingreso).
    (v_org, v_event.id, 'already_used', 'ticket', 'operator', 'Puerta 1', 'Pedro', 'device-1',
      gen_random_uuid(), false, null, md5('p1'), now() - interval '1 second', now(), '{}'::jsonb),
    -- Planilla de papel: no es ritmo de la puerta ni un puesto.
    (v_org, v_event.id, 'checked_in', 'ticket', 'server', null, 'Mesa', 'paper:listado-1',
      gen_random_uuid(), false, null, null, now() - interval '1 second', now(), '{}'::jsonb);

  v_center := public.staff_get_event_command_center('test-command-center-honest', 30);

  -- 1. Ritmo a la hora real.
  select (s ->> 'count')::int into v_bucket
  from jsonb_array_elements(v_center #> '{rate,series}') s
  where (s ->> 'minute')::timestamptz = v_offline_minute;
  select (s ->> 'count')::int into v_now_bucket
  from jsonb_array_elements(v_center #> '{rate,series}') s
  where (s ->> 'minute')::timestamptz = date_trunc('minute', now());
  if coalesce(v_bucket, 0) <> 1 then
    raise exception 'FALLO: el ingreso sin señal no cae en su minuto (%): %', v_bucket, v_center -> 'rate';
  end if;
  if coalesce(v_now_bucket, 0) <> 1 then
    raise exception 'FALLO: el minuto actual tiene % ingresos (esperado 1: Beto, sin el sync de Ana)', v_now_bucket;
  end if;
  if (select sum((s ->> 'count')::int) from jsonb_array_elements(v_center #> '{rate,series}') s) <> 2 then
    raise exception 'FALLO: el ritmo no suma los 2 ingresos: %', v_center -> 'rate';
  end if;
  if (select sum((g ->> 'count')::int) from jsonb_array_elements(v_center -> 'byGate') g) <> 2 then
    raise exception 'FALLO: por puerta no son los 2 ingresos de check_ins: %', v_center -> 'byGate';
  end if;

  -- 2. Puesto de Pedro: 3 escaneos (2 ingresos + 1 rechazo), 1 sin señal.
  select s into v_station from jsonb_array_elements(v_center -> 'stations') s where s ->> 'station' = 'Pedro';
  raise notice 'puesto: %', v_station;
  if (v_station ->> 'scansToday')::int <> 3 or (v_station ->> 'admittedToday')::int <> 2 then
    raise exception 'FALLO: escaneos % / ingresos % (esperado 3 / 2)',
      v_station ->> 'scansToday', v_station ->> 'admittedToday';
  end if;
  if (v_station ->> 'offlineToday')::int <> 1 then
    raise exception 'FALLO: sin señal % (esperado 1: lo que admitió el servidor)', v_station ->> 'offlineToday';
  end if;
  if (v_station ->> 'admittedLast15')::int <> 1 or (v_station ->> 'scansLast15')::int <> 2 then
    raise exception 'FALLO: últimos 15 min: % ingresos / % escaneos (esperado 1 / 2)',
      v_station ->> 'admittedLast15', v_station ->> 'scansLast15';
  end if;
  if exists (select 1 from jsonb_array_elements(v_center -> 'stations') s where s ->> 'station' = 'Mesa') then
    raise exception 'FALLO: la planilla aparece como puesto';
  end if;

  -- 3. Esperados hoy.
  if (v_center #>> '{people,competitorsExpectedToday}')::int <> 1 then
    raise exception 'FALLO: esperados hoy % (esperado 1: Ana)', v_center #>> '{people,competitorsExpectedToday}';
  end if;
  if (v_center #>> '{people,competitorsConfirmed}')::int <> 2 then
    raise exception 'FALLO: confirmados % (esperado 2)', v_center #>> '{people,competitorsConfirmed}';
  end if;

  -- 4. Informe.
  v_report := public.staff_get_event_scan_error_report('test-command-center-honest',
    now() - interval '2 hours', now() + interval '1 hour', 50);
  if (v_report #>> '{summary,total}')::int <> 5 or (v_report #>> '{summary,previewed}')::int <> 2 then
    raise exception 'FALLO: informe total % / vistas previas % (esperado 5 / 2)',
      v_report #>> '{summary,total}', v_report #>> '{summary,previewed}';
  end if;
  v_hours := v_report -> 'byHour';
  if (select sum((h ->> 'admitted')::int) from jsonb_array_elements(v_hours) h) <> 4
     or (select sum((h ->> 'rejected')::int) from jsonb_array_elements(v_hours) h) <> 1 then
    raise exception 'FALLO: por hora no separa admitidos y rechazados: %', v_hours;
  end if;
end $flow$;

rollback;
