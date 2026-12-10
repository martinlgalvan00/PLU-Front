-- Un juego de credenciales es una persona en la puerta general
-- (20280115100000), contando sólo credenciales que abren la puerta general
-- (20280122100000: el ENTRENADOR que entró al calor no frena a su
-- Espectador). Contra las RPC reales, en una transacción con rollback.
--
--   docker exec -i supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/ticket_bundle_one_entry_per_person.sql
--
-- staff_check_in_ticket usa el reloj real: las jornadas se arman alrededor de
-- hoy en Argentina.

begin;

do $flow$
declare
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_event public.events;
  v_type public.ticket_types;
  v_multi public.ticket_types;
  v_athlete uuid;
  v_order uuid;
  v_day_yesterday uuid;
  v_day_today uuid;
  v_day_tomorrow uuid;
  v_a_spec public.tickets;
  v_a_coach public.tickets;
  v_b_spec public.tickets;
  v_b_coach public.tickets;
  v_c_spec public.tickets;
  v_c_coach public.tickets;
  v_d_spec public.tickets;
  v_d_coach public.tickets;
  v_e_spec public.tickets;
  v_e_coach public.tickets;
  v_f_spec public.tickets;
  v_f_coach public.tickets;
  v_m_spec public.tickets;
  v_row record;
  v_failed boolean;
  v_message text;
  v_result jsonb;
begin
  insert into public.athletes (full_name, email, document_id)
  values ('Entrenador Persona', 'one-entry-person@example.test', '30999201') returning id into v_athlete;

  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, rules)
  values ('test-one-entry-person', 'Evento de prueba', 'Sede', 'CABA', now() - interval '1 day',
          now() + interval '3 days', true, 'inscripcion_abierta', 'ARS', '{"ticketsEnabled": true}'::jsonb)
  returning * into v_event;

  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 0, 'Día 1', v_today - 1) returning id into v_day_yesterday;
  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 1, 'Día 2', v_today) returning id into v_day_today;
  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 2, 'Día 3', v_today + 1) returning id into v_day_tomorrow;

  insert into public.ticket_types (event_id, name, price, quota, active, qr_validity_mode, access_usage_mode)
  values (v_event.id, 'Entrenador 1 día', 25000, 50, true, 'first_entry_day', 'once_total')
  returning * into v_type;
  insert into public.ticket_type_days values
    (v_type.id, v_day_yesterday), (v_type.id, v_day_today), (v_type.id, v_day_tomorrow);

  -- Pase de todas las jornadas con un solo QR: no tiene juego, no cambia nada.
  insert into public.ticket_types (event_id, name, price, quota, active, qr_validity_mode, access_usage_mode)
  values (v_event.id, 'Todas las jornadas', 40000, 50, true, 'event_days', 'once_per_event_day')
  returning * into v_multi;
  insert into public.ticket_type_days values
    (v_multi.id, v_day_yesterday), (v_multi.id, v_day_today), (v_multi.id, v_day_tomorrow);

  insert into public.ticket_orders (event_id, amount, status, buyer_athlete_id)
  values (v_event.id, 200000, 'aprobado', v_athlete) returning id into v_order;

  -- Juegos A–F: Espectador (puerta general) + ENTRENADOR (entrada en calor).
  -- Los juegos C y F tienen un ENTRENADOR que además abre la puerta general.
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, gate_code,
                              credential_label, credential_scopes, bundle_id, is_primary_credential)
  values
    ('TCK-OEP-A1', v_order, v_event.id, v_type.id, 'Ana', '30222201', 25000, 'pagada', 'first_entry_day', 'QEP-AAA',
     'Espectador', array['gate_tickets'], '00000000-0000-4000-8000-00000000000a', true),
    ('TCK-OEP-A2', v_order, v_event.id, v_type.id, 'Ana', '30222201', 0, 'pagada', 'first_entry_day', 'QEP-AAB',
     'ENTRENADOR', array['athletes_coaches'], '00000000-0000-4000-8000-00000000000a', false),
    ('TCK-OEP-B1', v_order, v_event.id, v_type.id, 'Beto', '30222202', 25000, 'pagada', 'first_entry_day', 'QEP-BBA',
     'Espectador', array['gate_tickets'], '00000000-0000-4000-8000-00000000000b', true),
    ('TCK-OEP-B2', v_order, v_event.id, v_type.id, 'Beto', '30222202', 0, 'pagada', 'first_entry_day', 'QEP-BBB',
     'ENTRENADOR', array['athletes_coaches'], '00000000-0000-4000-8000-00000000000b', false),
    ('TCK-OEP-C1', v_order, v_event.id, v_type.id, 'Ceci', '30222203', 25000, 'pagada', 'first_entry_day', 'QEP-CCA',
     'Espectador', array['gate_tickets'], '00000000-0000-4000-8000-00000000000c', true),
    ('TCK-OEP-C2', v_order, v_event.id, v_type.id, 'Ceci', '30222203', 0, 'pagada', 'first_entry_day', 'QEP-CCB',
     'ENTRENADOR', array['gate_tickets', 'athletes_coaches'], '00000000-0000-4000-8000-00000000000c', false),
    ('TCK-OEP-D1', v_order, v_event.id, v_type.id, 'Dani', '30222204', 25000, 'pagada', 'first_entry_day', 'QEP-DDA',
     'Espectador', array['gate_tickets'], '00000000-0000-4000-8000-00000000000d', true),
    ('TCK-OEP-D2', v_order, v_event.id, v_type.id, 'Dani', '30222204', 0, 'pagada', 'first_entry_day', 'QEP-DDB',
     'ENTRENADOR', array['athletes_coaches'], '00000000-0000-4000-8000-00000000000d', false),
    ('TCK-OEP-E1', v_order, v_event.id, v_type.id, 'Eli', '30222205', 25000, 'pagada', 'first_entry_day', 'QEP-EEA',
     'Espectador', array['gate_tickets'], '00000000-0000-4000-8000-00000000000e', true),
    ('TCK-OEP-E2', v_order, v_event.id, v_type.id, 'Eli', '30222205', 0, 'pagada', 'first_entry_day', 'QEP-EEB',
     'ENTRENADOR', array['athletes_coaches'], '00000000-0000-4000-8000-00000000000e', false),
    ('TCK-OEP-F1', v_order, v_event.id, v_type.id, 'Fede', '30222207', 25000, 'pagada', 'first_entry_day', 'QEP-FFA',
     'Espectador', array['gate_tickets'], '00000000-0000-4000-8000-00000000000f', true),
    ('TCK-OEP-F2', v_order, v_event.id, v_type.id, 'Fede', '30222207', 0, 'pagada', 'first_entry_day', 'QEP-FFB',
     'ENTRENADOR', array['gate_tickets', 'athletes_coaches'], '00000000-0000-4000-8000-00000000000f', false);
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, gate_code)
  values ('TCK-OEP-M1', v_order, v_event.id, v_multi.id, 'Mora', '30222206', 40000, 'pagada', 'event_days', 'QEP-MMA');

  select * into v_a_spec from public.tickets where ticket_code = 'TCK-OEP-A1';
  select * into v_a_coach from public.tickets where ticket_code = 'TCK-OEP-A2';
  select * into v_b_spec from public.tickets where ticket_code = 'TCK-OEP-B1';
  select * into v_b_coach from public.tickets where ticket_code = 'TCK-OEP-B2';
  select * into v_c_spec from public.tickets where ticket_code = 'TCK-OEP-C1';
  select * into v_c_coach from public.tickets where ticket_code = 'TCK-OEP-C2';
  select * into v_d_spec from public.tickets where ticket_code = 'TCK-OEP-D1';
  select * into v_d_coach from public.tickets where ticket_code = 'TCK-OEP-D2';
  select * into v_e_spec from public.tickets where ticket_code = 'TCK-OEP-E1';
  select * into v_e_coach from public.tickets where ticket_code = 'TCK-OEP-E2';
  select * into v_f_spec from public.tickets where ticket_code = 'TCK-OEP-F1';
  select * into v_f_coach from public.tickets where ticket_code = 'TCK-OEP-F2';
  select * into v_m_spec from public.tickets where ticket_code = 'TCK-OEP-M1';

  -- 1. Juego A: entra el Espectador por la puerta general. El ENTRENADOR sigue
  --    entrando a la entrada en calor ese día (regla de siempre)…
  perform public.staff_check_in_ticket(v_a_spec.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  perform public.staff_check_in_ticket(v_a_coach.qr_token, 'Entrada en calor', 'staff:test', 'athletes_coaches');

  -- 2. …pero forzado por la puerta general no deja pasar a nadie más.
  perform public.staff_check_in_ticket(v_b_spec.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  v_failed := false;
  begin
    perform public.staff_force_check_in_ticket(v_b_coach.qr_token, 'Puerta', 'staff:test', 'gate_tickets',
      'zone', 'perdió el QR de espectador');
  exception when sqlstate 'PLU06' then
    v_failed := true;
    v_message := sqlerrm;
  end;
  if not v_failed then
    raise exception '2. el QR de ENTRENADOR forzado por la puerta dejó entrar a una segunda persona';
  end if;
  if position('Espectador' in v_message) = 0 then
    raise exception '2. el rechazo tendría que nombrar la credencial con la que entró: %', v_message;
  end if;

  -- 3. Juego D (10/12): entra primero el ENTRENADOR por la entrada en calor.
  --    Su QR no abre la puerta general, así que el Espectador sigue pasando
  --    por la general ese día, una sola vez, y el día queda trabado para los
  --    dos: mañana no abre ninguno.
  perform public.staff_check_in_ticket(v_d_coach.qr_token, 'Entrada en calor', 'staff:test', 'athletes_coaches');
  perform public.staff_check_in_ticket(v_d_spec.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_d_spec.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  exception when sqlstate 'PLU06' then
    v_failed := true;
  end;
  if not v_failed then raise exception '3. el Espectador del juego D entró dos veces el mismo día'; end if;
  for v_row in
    select t.credential_label, w.validity_status
    from public.tickets t
    cross join lateral plu_private.resolve_ticket_type_access_window(t.id, now() + interval '1 day') w
    where t.bundle_id = '00000000-0000-4000-8000-00000000000d'
  loop
    if v_row.validity_status = 'valid' then
      raise exception '3. tras entrar hoy, mañana el QR % del juego D volvería a abrir', v_row.credential_label;
    end if;
  end loop;

  -- 4. Juego F: un ENTRENADOR que TAMBIÉN abre la puerta general sí cuenta,
  --    aunque haya entrado por el calor (check_ins no guarda la zona: se
  --    elige el lado seguro). Lo mismo desde el panel, sin zona asignada.
  perform public.staff_check_in_ticket(v_f_coach.qr_token, 'Entrada en calor', 'staff:test', 'athletes_coaches');
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_f_spec.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  exception when sqlstate 'PLU06' then
    v_failed := true;
    v_message := sqlerrm;
  end;
  if not v_failed then raise exception '4. un ENTRENADOR con puerta general entró y su Espectador pasó como otra persona'; end if;
  if position('ENTRENADOR' in v_message) = 0 then
    raise exception '4. el rechazo tendría que nombrar la credencial con la que entró: %', v_message;
  end if;
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_f_spec.qr_token, 'Panel', 'staff:test', null);
  exception when sqlstate 'PLU06' then
    v_failed := true;
  end;
  if not v_failed then raise exception '4. desde el panel el Espectador del juego F entró igual'; end if;

  -- 5. Juego C: el ENTRENADOR abre puerta general y calor. Entra el Espectador;
  --    el ENTRENADOR ya no entra por la puerta, sí por la entrada en calor.
  perform public.staff_check_in_ticket(v_c_spec.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_c_coach.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  exception when sqlstate 'PLU06' then
    v_failed := true;
  end;
  if not v_failed then raise exception '5. el ENTRENADOR con puerta general entró como segunda persona'; end if;
  perform public.staff_check_in_ticket(v_c_coach.qr_token, 'Entrada en calor', 'staff:test', 'athletes_coaches');

  -- 6. Un pase sin juego no cambia: entra hoy una vez.
  perform public.staff_check_in_ticket(v_m_spec.qr_token, 'Puerta', 'staff:test', 'gate_tickets');

  -- 7. H3: forzar vigencia en un pase de 1 día traba el día del juego.
  --    Juego E con mañana elegido: hoy está "upcoming" y entra forzado.
  update public.tickets set chosen_event_day_id = v_day_tomorrow
  where bundle_id = '00000000-0000-4000-8000-00000000000e';
  perform public.staff_force_check_in_ticket(v_e_spec.qr_token, 'Puerta', 'staff:test', 'gate_tickets',
    'validity', 'vino hoy en vez de mañana');
  select * into v_e_coach from public.tickets where id = v_e_coach.id;
  if v_e_coach.access_activated_at is null then
    raise exception '7. el ingreso forzado no trabó el día del juego';
  end if;
  select * into v_row from plu_private.resolve_ticket_type_access_window(v_e_spec.id, now() + interval '1 day');
  if v_row.validity_status = 'valid' then
    raise exception '7. tras el ingreso forzado de hoy, mañana el pase volvería a abrir';
  end if;

  -- 8. H2: planilla en papel de AYER cargada hoy. Juego B sin usar → se
  --    resetea para probar sólo el trabado por papel.
  delete from public.check_ins where ticket_id in (v_b_spec.id, v_b_coach.id);
  update public.tickets set access_activated_at = null where bundle_id = '00000000-0000-4000-8000-00000000000b';
  v_result := public.staff_lock_ticket_day_from_paper(v_b_spec.id,
    ((v_today - 1)::timestamp + interval '17 hours') at time zone 'America/Argentina/Buenos_Aires',
    'staff:test', 'PLA-TEST');
  if (v_result ->> 'locked')::int <> 2 then
    raise exception '8. la planilla de ayer tendría que trabar los 2 QRs, trabó: %', v_result;
  end if;
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_b_spec.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  exception when sqlstate 'PLU15' then
    v_failed := true;
  end;
  if not v_failed then raise exception '8. tildado ayer en papel, el pase de 1 día volvió a entrar hoy'; end if;

  -- 9. Papel sobre un pase que no es de 1 día, o ya trabado: no toca nada.
  v_result := public.staff_lock_ticket_day_from_paper(v_m_spec.id, now() - interval '1 day', 'staff:test', 'PLA-TEST');
  if (v_result ->> 'locked')::int <> 0 or v_result ->> 'reason' <> 'not_single_day' then
    raise exception '9. un pase de todas las jornadas no se traba por papel: %', v_result;
  end if;
  v_result := public.staff_lock_ticket_day_from_paper(v_a_spec.id, now() - interval '1 day', 'staff:test', 'PLA-TEST');
  if v_result ->> 'reason' <> 'already_locked' then
    raise exception '9. un pase ya trabado no se vuelve a trabar: %', v_result;
  end if;

  -- 10. Hora de planilla en el futuro: rechazada.
  v_failed := false;
  begin
    perform public.staff_lock_ticket_day_from_paper(v_c_spec.id, now() + interval '1 day', 'staff:test', 'PLA-TEST');
  exception when sqlstate 'PLU01' then
    v_failed := true;
  end;
  if not v_failed then raise exception '10. una hora de planilla futura trabó el día'; end if;

  -- 11. Sin permisos para el público.
  if has_function_privilege('anon', 'public.staff_lock_ticket_day_from_paper(uuid,timestamptz,text,text)', 'execute')
     or has_function_privilege('authenticated', 'public.staff_lock_ticket_day_from_paper(uuid,timestamptz,text,text)', 'execute') then
    raise exception '11. staff_lock_ticket_day_from_paper quedó ejecutable por anon/authenticated';
  end if;

  raise notice 'OK: un juego es una persona en la puerta general (sólo cuentan credenciales que la abren), la entrada en calor sigue, forzar vigencia y el papel de otro día traban el día del pase de 1 día.';
end;
$flow$;

rollback;
