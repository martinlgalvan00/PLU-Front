-- Reingreso del día (20280201100000), contra las RPC reales, en una
-- transacción con rollback.
--
--   docker exec -i supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/same_day_reentry_flow.sql
--
-- Quien entró HOY por la puerta con ESTA credencial reingresa sin otro
-- check_in y deja la auditoría. No reingresa: otra credencial del juego (la
-- persona entró con el ENTRENADOR), un ingreso de otro día, quien todavía no
-- entró, la entrada en calor. Dos confirmaciones quedan en un solo registro.
-- staff_check_in_ticket usa el reloj real: las jornadas van alrededor de hoy.

begin;

do $flow$
declare
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_event public.events;
  v_type public.ticket_types;
  v_athlete uuid;
  v_order uuid;
  v_day_yesterday uuid;
  v_day_today uuid;
  v_solo public.tickets;
  v_old public.tickets;
  v_new public.tickets;
  v_spec public.tickets;
  v_coach public.tickets;
  v_result jsonb;
  v_again jsonb;
  v_failed boolean;
  v_code text;
  v_count integer;
begin
  insert into public.athletes (full_name, email, document_id)
  values ('Persona Reingreso', 'same-day-reentry@example.test', '30999301') returning id into v_athlete;

  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, rules)
  values ('test-same-day-reentry', 'Evento de prueba', 'Sede', 'CABA', now() - interval '1 day',
          now() + interval '2 days', true, 'inscripcion_abierta', 'ARS', '{"ticketsEnabled": true}'::jsonb)
  returning * into v_event;

  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 0, 'Día 1', v_today - 1) returning id into v_day_yesterday;
  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 1, 'Día 2', v_today) returning id into v_day_today;

  insert into public.ticket_types (event_id, name, price, quota, active, qr_validity_mode, access_usage_mode)
  values (v_event.id, 'Dos días', 35000, 50, true, 'event_days', 'once_per_event_day')
  returning * into v_type;
  insert into public.ticket_type_days values (v_type.id, v_day_yesterday), (v_type.id, v_day_today);

  insert into public.ticket_orders (event_id, amount, status, buyer_athlete_id)
  values (v_event.id, 140000, 'aprobado', v_athlete) returning id into v_order;

  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, gate_code,
                              credential_label, credential_scopes, bundle_id, is_primary_credential)
  values
    ('TCK-SDR-S1', v_order, v_event.id, v_type.id, 'Sol', '30333301', 35000, 'pagada', 'event_days', 'SDR-AAA',
     'Entrada', array['gate_tickets'], null, true),
    ('TCK-SDR-O1', v_order, v_event.id, v_type.id, 'Oscar', '30333302', 35000, 'pagada', 'event_days', 'SDR-BBB',
     'Entrada', array['gate_tickets'], null, true),
    ('TCK-SDR-N1', v_order, v_event.id, v_type.id, 'Nora', '30333303', 35000, 'pagada', 'event_days', 'SDR-CCC',
     'Entrada', array['gate_tickets'], null, true),
    -- Juego de dos credenciales que abren las dos zonas (producción del 13/12).
    ('TCK-SDR-P1', v_order, v_event.id, v_type.id, 'Pato', '30333304', 35000, 'pagada', 'event_days', 'SDR-DDA',
     'Espectador', array['gate_tickets', 'athletes_coaches'], '00000000-0000-4000-8000-0000000000d1', true),
    ('TCK-SDR-P2', v_order, v_event.id, v_type.id, 'Pato', '30333304', 0, 'pagada', 'event_days', 'SDR-DDB',
     'ENTRENADOR', array['gate_tickets', 'athletes_coaches'], '00000000-0000-4000-8000-0000000000d1', false);

  select * into v_solo from public.tickets where ticket_code = 'TCK-SDR-S1';
  select * into v_old from public.tickets where ticket_code = 'TCK-SDR-O1';
  select * into v_new from public.tickets where ticket_code = 'TCK-SDR-N1';
  select * into v_spec from public.tickets where ticket_code = 'TCK-SDR-P1';
  select * into v_coach from public.tickets where ticket_code = 'TCK-SDR-P2';

  -- 1. Entró hoy por la puerta: reingresa sin otro check_in y con auditoría.
  perform public.staff_check_in_ticket(v_solo.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  v_result := public.staff_reenter_ticket(v_solo.qr_token, 'Puerta 2', 'staff:test', 'gate_tickets');
  if (v_result -> 'reentry' ->> 'replayed')::boolean then
    raise exception '1. el primer reingreso salió como repetido: %', v_result;
  end if;
  if v_result -> 'checkIn' ->> 'gate' <> 'Puerta' then
    raise exception '1. el reingreso tendría que decir por dónde entró hoy: %', v_result;
  end if;
  select count(*) into v_count from public.check_ins where ticket_id = v_solo.id;
  if v_count <> 1 then raise exception '1. el reingreso escribió otro ingreso (%)', v_count; end if;
  select count(*) into v_count from public.domain_audit_logs
  where entity_type = 'ticket' and entity_id = v_solo.id::text and action = 'ticket.reentered'
    and metadata ->> 'gate' = 'Puerta 2' and actor_id = 'staff:test';
  if v_count <> 1 then raise exception '1. el reingreso no quedó en la auditoría (%)', v_count; end if;

  -- 2. Doble toque: el segundo es el mismo reingreso, sin otro registro.
  v_again := public.staff_reenter_ticket(v_solo.qr_token, 'Puerta 2', 'staff:test', 'gate_tickets');
  if not (v_again -> 'reentry' ->> 'replayed')::boolean then
    raise exception '2. el doble toque registró otro reingreso: %', v_again;
  end if;
  select count(*) into v_count from public.domain_audit_logs
  where entity_type = 'ticket' and entity_id = v_solo.id::text and action = 'ticket.reentered';
  if v_count <> 1 then raise exception '2. quedaron % reingresos', v_count; end if;

  -- 3. Un ingreso de otro día no habilita el reingreso (PLU18).
  perform public.staff_check_in_ticket(v_old.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  update public.check_ins
  set scanned_at = scanned_at - interval '1 day', access_window_key = 'event_day:' || (v_today - 1)::text
  where ticket_id = v_old.id;
  v_failed := false;
  begin
    perform public.staff_reenter_ticket(v_old.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  exception when sqlstate 'PLU18' then v_failed := true;
  end;
  if not v_failed then raise exception '3. un ingreso de ayer habilitó el reingreso de hoy'; end if;

  -- 4. Quien todavía no entró no reingresa: tiene que registrar el ingreso.
  v_failed := false;
  begin
    perform public.staff_reenter_ticket(v_new.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  exception when sqlstate 'PLU18' then v_failed := true;
  end;
  if not v_failed then raise exception '4. reingresó alguien que no entró'; end if;

  -- 5. La entrada en calor no tiene reingreso.
  v_failed := false;
  begin
    perform public.staff_reenter_ticket(v_solo.qr_token, 'Calor', 'staff:test', 'athletes_coaches');
  exception when sqlstate 'PLU16' then v_failed := true;
  end;
  if not v_failed then raise exception '5. hubo reingreso en la entrada en calor'; end if;

  -- 6. Juego: la persona entró por la puerta con el ENTRENADOR. El Espectador
  --    no "reingresa" (el QR que sobra no le sirve a otra persona); el
  --    ENTRENADOR sí.
  perform public.staff_check_in_ticket(v_coach.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  v_failed := false;
  begin
    perform public.staff_reenter_ticket(v_spec.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  exception when sqlstate 'PLU18' then v_failed := true;
  end;
  if not v_failed then raise exception '6. el Espectador reingresó con el ingreso del ENTRENADOR'; end if;
  perform public.staff_reenter_ticket(v_coach.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  select count(*) into v_count from public.check_ins where ticket_id in (v_spec.id, v_coach.id);
  if v_count <> 1 then raise exception '6. el juego tiene % ingresos', v_count; end if;

  -- 7. Sin permisos para el público.
  if has_function_privilege('anon', 'public.staff_reenter_ticket(uuid,text,text,text)', 'execute')
     or has_function_privilege('authenticated', 'public.staff_reenter_ticket(uuid,text,text,text)', 'execute')
     or has_function_privilege('anon', 'public.staff_reenter_registration(uuid,text,text,text)', 'execute')
     or has_function_privilege('authenticated', 'public.staff_reenter_registration(uuid,text,text,text)', 'execute') then
    raise exception '7. las funciones del reingreso quedaron ejecutables por anon/authenticated';
  end if;

  raise notice 'OK: reingreso del día sin otro ingreso, una vez por doble toque, sólo la credencial que entró hoy por la puerta.';
end;
$flow$;

rollback;
