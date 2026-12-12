-- El ENTRENADOR entra por la puerta general con su credencial Espectador
-- (20280130100000, pedido del usuario el 12/12/2026). Contra las RPC reales,
-- en una transacción con rollback.
--
--   docker exec -i supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/coach_enters_with_spectator.sql
--
-- staff_check_in_ticket usa el reloj real: las jornadas se arman alrededor de
-- hoy en Argentina.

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
  v_day_tomorrow uuid;
  v_a_spec public.tickets;
  v_a_coach public.tickets;
  v_b_spec public.tickets;
  v_b_coach public.tickets;
  v_c_spec public.tickets;
  v_c_coach public.tickets;
  v_d_coach public.tickets;
  v_e_solo public.tickets;
  v_f_spec public.tickets;
  v_g_spec public.tickets;
  v_g_coach public.tickets;
  v_failed boolean;
  v_result jsonb;
  v_def text;
begin
  insert into public.athletes (full_name, email, document_id)
  values ('Entrenador Espectador', 'coach-spectator@example.test', '30999301') returning id into v_athlete;

  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, rules)
  values ('test-coach-spectator', 'Evento de prueba', 'Sede', 'CABA', now() - interval '1 day',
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

  insert into public.ticket_orders (event_id, amount, status, buyer_athlete_id)
  values (v_event.id, 200000, 'aprobado', v_athlete) returning id into v_order;

  -- Juegos A, B, C, D, G: Espectador (puerta general) + ENTRENADOR (calor).
  -- E: credencial suelta, sin juego, que sólo abre el calor.
  -- F: sólo el Espectador del juego.
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, gate_code,
                              credential_label, credential_scopes, bundle_id, is_primary_credential)
  values
    ('TCK-CSP-A1', v_order, v_event.id, v_type.id, 'Ana', '30333301', 25000, 'pagada', 'first_entry_day', 'CSP-AAA',
     'Espectador', array['gate_tickets'], '00000000-0000-4000-8000-0000000000a1', true),
    ('TCK-CSP-A2', v_order, v_event.id, v_type.id, 'Ana', '30333301', 0, 'pagada', 'first_entry_day', 'CSP-AAB',
     'ENTRENADOR', array['athletes_coaches'], '00000000-0000-4000-8000-0000000000a1', false),
    ('TCK-CSP-B1', v_order, v_event.id, v_type.id, 'Beto', '30333302', 25000, 'pagada', 'first_entry_day', 'CSP-BBA',
     'Espectador', array['gate_tickets'], '00000000-0000-4000-8000-0000000000b1', true),
    ('TCK-CSP-B2', v_order, v_event.id, v_type.id, 'Beto', '30333302', 0, 'pagada', 'first_entry_day', 'CSP-BBB',
     'ENTRENADOR', array['athletes_coaches'], '00000000-0000-4000-8000-0000000000b1', false),
    ('TCK-CSP-C1', v_order, v_event.id, v_type.id, 'Ceci', '30333303', 25000, 'pagada', 'first_entry_day', 'CSP-CCA',
     'Espectador', array['gate_tickets'], '00000000-0000-4000-8000-0000000000c1', true),
    ('TCK-CSP-C2', v_order, v_event.id, v_type.id, 'Ceci', '30333303', 0, 'pagada', 'first_entry_day', 'CSP-CCB',
     'ENTRENADOR', array['athletes_coaches'], '00000000-0000-4000-8000-0000000000c1', false),
    ('TCK-CSP-D1', v_order, v_event.id, v_type.id, 'Dani', '30333304', 25000, 'pagada', 'first_entry_day', 'CSP-DDA',
     'Espectador', array['gate_tickets'], '00000000-0000-4000-8000-0000000000d1', true),
    ('TCK-CSP-D2', v_order, v_event.id, v_type.id, 'Dani', '30333304', 0, 'pagada', 'first_entry_day', 'CSP-DDB',
     'ENTRENADOR', array['athletes_coaches'], '00000000-0000-4000-8000-0000000000d1', false),
    ('TCK-CSP-F1', v_order, v_event.id, v_type.id, 'Fede', '30333306', 25000, 'pagada', 'first_entry_day', 'CSP-FFA',
     'Espectador', array['gate_tickets'], '00000000-0000-4000-8000-0000000000f1', true),
    ('TCK-CSP-G1', v_order, v_event.id, v_type.id, 'Gabi', '30333307', 25000, 'pagada', 'first_entry_day', 'CSP-GGA',
     'Espectador', array['gate_tickets'], '00000000-0000-4000-8000-0000000000e7', true),
    ('TCK-CSP-G2', v_order, v_event.id, v_type.id, 'Gabi', '30333307', 0, 'pagada', 'first_entry_day', 'CSP-GGB',
     'ENTRENADOR', array['athletes_coaches'], '00000000-0000-4000-8000-0000000000e7', false);
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, gate_code, credential_label, credential_scopes)
  values ('TCK-CSP-E1', v_order, v_event.id, v_type.id, 'Eli', '30333305', 25000, 'pagada', 'first_entry_day',
          'CSP-EEA', 'ENTRENADOR', array['athletes_coaches']);

  select * into v_a_spec from public.tickets where ticket_code = 'TCK-CSP-A1';
  select * into v_a_coach from public.tickets where ticket_code = 'TCK-CSP-A2';
  select * into v_b_spec from public.tickets where ticket_code = 'TCK-CSP-B1';
  select * into v_b_coach from public.tickets where ticket_code = 'TCK-CSP-B2';
  select * into v_c_spec from public.tickets where ticket_code = 'TCK-CSP-C1';
  select * into v_c_coach from public.tickets where ticket_code = 'TCK-CSP-C2';
  select * into v_d_coach from public.tickets where ticket_code = 'TCK-CSP-D2';
  select * into v_e_solo from public.tickets where ticket_code = 'TCK-CSP-E1';
  select * into v_f_spec from public.tickets where ticket_code = 'TCK-CSP-F1';
  select * into v_g_spec from public.tickets where ticket_code = 'TCK-CSP-G1';
  select * into v_g_coach from public.tickets where ticket_code = 'TCK-CSP-G2';

  -- 1. Juego A: el ENTRENADOR en la puerta general entra con su Espectador.
  v_result := public.staff_check_in_ticket(v_a_coach.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  if v_result ->> 'admittedVia' is distinct from 'bundle_sibling' then
    raise exception '1. sin admittedVia: %', v_result;
  end if;
  if (v_result ->> 'admittedTicketId')::uuid is distinct from v_a_spec.id then
    raise exception '1. admittedTicketId no es el Espectador: %', v_result ->> 'admittedTicketId';
  end if;
  if v_result ->> 'admittedCredentialLabel' is distinct from 'Espectador' then
    raise exception '1. admittedCredentialLabel: %', v_result ->> 'admittedCredentialLabel';
  end if;
  if (v_result -> 'ticket' ->> 'qr_token')::uuid is distinct from v_a_coach.qr_token then
    raise exception '1. ticket del resultado no es la credencial escaneada';
  end if;
  if not exists (select 1 from public.check_ins where ticket_id = v_a_spec.id) then
    raise exception '1. el ingreso no quedó en el Espectador';
  end if;
  if exists (select 1 from public.check_ins where ticket_id = v_a_coach.id) then
    raise exception '1. el ingreso quedó en el ENTRENADOR';
  end if;
  select * into v_a_coach from public.tickets where id = v_a_coach.id;
  if v_a_coach.credential_scopes is distinct from array['athletes_coaches'] then
    raise exception '1. la credencial escaneada cambió';
  end if;
  -- …el Espectador ya no entra otra vez por la general…
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_a_spec.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  exception when sqlstate 'PLU06' then
    v_failed := true;
  end;
  if not v_failed then raise exception '1. el Espectador entró dos veces'; end if;
  -- …ni el ENTRENADOR de nuevo por la general…
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_a_coach.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  exception when sqlstate 'PLU06' then
    v_failed := true;
  end;
  if not v_failed then raise exception '1. el ENTRENADOR repitió por la general'; end if;
  -- …y el ENTRENADOR sigue entrando al calor, sin redirección.
  v_result := public.staff_check_in_ticket(v_a_coach.qr_token, 'Entrada en calor', 'staff:test', 'athletes_coaches');
  if v_result ? 'admittedVia' then raise exception '1. el calor se redirigió'; end if;
  if not exists (select 1 from public.check_ins where ticket_id = v_a_coach.id) then
    raise exception '1. el ENTRENADOR no entró al calor';
  end if;

  -- 2. Juego B: el Espectador entró primero; el ENTRENADOR en la general no.
  perform public.staff_check_in_ticket(v_b_spec.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_b_coach.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  exception when sqlstate 'PLU06' then
    v_failed := true;
  end;
  if not v_failed then raise exception '2. el ENTRENADOR entró como segunda persona'; end if;

  -- 3. Juego C: el día quedó trabado ayer. El ENTRENADOR en la general recibe
  --    el rechazo de vigencia de su Espectador, y su credencial queda igual.
  perform plu_private.lock_ticket_bundle_entry_day(v_c_spec.id, now() - interval '1 day');
  select * into v_c_coach from public.tickets where id = v_c_coach.id;
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_c_coach.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  exception when sqlstate 'PLU14' or sqlstate 'PLU15' then
    v_failed := true;
  end;
  if not v_failed then raise exception '3. entró en un día que no es el del pase'; end if;
  if exists (select 1 from public.tickets t where t.id = v_c_coach.id
             and t.access_activated_at is distinct from v_c_coach.access_activated_at) then
    raise exception '3. la credencial escaneada cambió';
  end if;

  -- 4. Juego D: sin zona del puesto (panel), comportamiento de siempre.
  v_result := public.staff_check_in_ticket(v_d_coach.qr_token, 'Puerta', 'staff:test', null);
  if v_result ? 'admittedVia' then raise exception '4. sin zona hubo redirección'; end if;
  if not exists (select 1 from public.check_ins where ticket_id = v_d_coach.id) then
    raise exception '4. el ENTRENADOR sin zona no entró sobre sí mismo';
  end if;

  -- 5. Credencial suelta que sólo abre el calor: PLU16 en la general.
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_e_solo.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  exception when sqlstate 'PLU16' then
    v_failed := true;
  end;
  if not v_failed then raise exception '5. una credencial sin juego entró por la general'; end if;

  -- 6. El Espectador en el calor sigue siendo otra zona.
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_f_spec.qr_token, 'Entrada en calor', 'staff:test', 'athletes_coaches');
  exception when sqlstate 'PLU16' then
    v_failed := true;
  end;
  if not v_failed then raise exception '6. el Espectador entró al calor'; end if;

  -- 7. Motor idempotente: la operación queda aceptada sin PLUE2 y el ingreso
  --    en el Espectador.
  v_result := public.staff_accredit(
    p_event_id => v_event.id, p_actor_id => 'staff:test', p_device_id => 'device:test',
    p_idempotency_key => 'coach-spectator-g', p_kind => 'ticket', p_qr_token => v_g_coach.qr_token,
    p_gate => 'Puerta', p_actor_label => 'staff:test', p_zone_scope => 'gate_tickets');
  if v_result ->> 'outcome' is distinct from 'ACCEPTED' then
    raise exception '7. el motor no aceptó: %', v_result;
  end if;
  if v_result -> 'result' ->> 'admittedVia' is distinct from 'bundle_sibling' then
    raise exception '7. el motor no trae admittedVia';
  end if;
  if not exists (select 1 from public.check_ins where ticket_id = v_g_spec.id) then
    raise exception '7. el motor no registró el ingreso en el Espectador';
  end if;

  -- 8. La definición vigente conserva la regla del juego y suma la hermana.
  v_def := pg_get_functiondef('public.staff_check_in_ticket(uuid,text,text,text)'::regprocedure);
  if position('ticket_bundle_gate_sibling' in v_def) = 0 or position('ticket_bundle_sibling_entry' in v_def) = 0 then
    raise exception '8. staff_check_in_ticket perdió la regla del juego o la hermana';
  end if;
  if has_function_privilege('anon', 'plu_private.ticket_bundle_gate_sibling(uuid)', 'execute')
     or has_function_privilege('authenticated', 'plu_private.ticket_bundle_gate_sibling(uuid)', 'execute') then
    raise exception '8. ticket_bundle_gate_sibling quedó ejecutable por anon/authenticated';
  end if;

  raise notice 'OK: el ENTRENADOR entra por la puerta general con su Espectador (una persona por juego), el calor y las demás zonas no cambian.';
end;
$flow$;

rollback;
