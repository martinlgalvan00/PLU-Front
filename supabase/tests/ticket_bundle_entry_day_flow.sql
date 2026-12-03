-- Pase de 1 día con dos credenciales (Espectador + ENTRENADOR) contra las RPC
-- reales (20271203100000). Las dos credenciales son UNA entrada: el primer
-- ingreso de cualquiera fija el día de las dos. Corre dentro de una
-- transacción y hace rollback.
--
--   docker cp supabase/tests/ticket_bundle_entry_day_flow.sql supabase_db_PLU-Front:/tmp/t.sql
--   MSYS_NO_PATHCONV=1 docker exec supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/t.sql
--
-- staff_check_in_ticket usa el reloj real, así que las jornadas se arman
-- alrededor de hoy en Argentina.

begin;

do $flow$
declare
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_event public.events;
  v_type public.ticket_types;
  v_athlete uuid;
  v_order uuid;
  v_bundle uuid := gen_random_uuid();
  v_bundle_old uuid := gen_random_uuid();
  v_bundle_pick uuid := gen_random_uuid();
  v_spectator public.tickets;
  v_coach public.tickets;
  v_old_spectator public.tickets;
  v_old_coach public.tickets;
  v_pick_spectator public.tickets;
  v_pick_coach public.tickets;
  v_other public.tickets;
  v_day_yesterday uuid;
  v_day_today uuid;
  v_day_tomorrow uuid;
  v_row record;
  v_failed boolean;
  v_result jsonb;
begin
  insert into public.athletes (full_name, email, document_id)
  values ('Entrenadora Prueba', 'bundle-day-coach@example.test', '30999101') returning id into v_athlete;

  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, rules)
  values ('test-bundle-day', 'Evento de prueba', 'Sede', 'CABA', now() - interval '1 day',
          now() + interval '3 days', true, 'inscripcion_abierta', 'ARS', '{"ticketsEnabled": true}'::jsonb)
  returning * into v_event;

  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 0, 'Día 1', v_today - 1) returning id into v_day_yesterday;
  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 1, 'Día 2', v_today) returning id into v_day_today;
  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 2, 'Día 3', v_today + 1) returning id into v_day_tomorrow;

  -- "ENTRENADOR 1 DÍA": cualquiera de las tres jornadas, una sola.
  insert into public.ticket_types (event_id, name, price, quota, active, qr_validity_mode, access_usage_mode)
  values (v_event.id, 'Entrenador 1 día', 25000, 50, true, 'first_entry_day', 'once_total')
  returning * into v_type;
  insert into public.ticket_type_days values
    (v_type.id, v_day_yesterday), (v_type.id, v_day_today), (v_type.id, v_day_tomorrow);

  insert into public.ticket_orders (event_id, amount, status, buyer_athlete_id)
  values (v_event.id, 75000, 'aprobado', v_athlete) returning id into v_order;

  -- Juego 1: sin usar. Espectador (tribuna) + ENTRENADOR (entrada en calor).
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, valid_from, valid_until, gate_code,
                              credential_label, credential_scopes, bundle_id, is_primary_credential)
  values ('TCK-BND-0001', v_order, v_event.id, v_type.id, 'Eva', '30111101', 25000, 'pagada', 'first_entry_day',
          (v_today - 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
          (v_today + 2)::timestamp at time zone 'America/Argentina/Buenos_Aires', 'BND-2AB',
          'Espectador', array['gate_tickets'], v_bundle, true)
  returning * into v_spectator;
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, valid_from, valid_until, gate_code,
                              credential_label, credential_scopes, bundle_id, is_primary_credential)
  values ('TCK-BND-0002', v_order, v_event.id, v_type.id, 'Eva', '30111101', 0, 'pagada', 'first_entry_day',
          (v_today - 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
          (v_today + 2)::timestamp at time zone 'America/Argentina/Buenos_Aires', 'BND-2AC',
          'ENTRENADOR', array['athletes_coaches'], v_bundle, false)
  returning * into v_coach;

  -- Otra persona, mismo tipo y misma orden: su juego no se toca.
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, valid_from, valid_until, gate_code,
                              credential_label, credential_scopes, bundle_id, is_primary_credential)
  values ('TCK-BND-0003', v_order, v_event.id, v_type.id, 'Otro', '30111102', 25000, 'pagada', 'first_entry_day',
          (v_today - 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
          (v_today + 2)::timestamp at time zone 'America/Argentina/Buenos_Aires', 'BND-2AD',
          'Espectador', array['gate_tickets'], gen_random_uuid(), true)
  returning * into v_other;

  -- Juego 2: el espectador ya entró AYER (sólo se escaneó ése).
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, valid_from, valid_until, gate_code,
                              credential_label, credential_scopes, bundle_id, is_primary_credential,
                              access_activated_at)
  values ('TCK-BND-0004', v_order, v_event.id, v_type.id, 'Sol', '30111103', 25000, 'pagada', 'first_entry_day',
          (v_today - 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
          v_today::timestamp at time zone 'America/Argentina/Buenos_Aires', 'BND-2AE',
          'Espectador', array['gate_tickets'], v_bundle_old, true,
          ((v_today - 1)::timestamp + interval '15 hours') at time zone 'America/Argentina/Buenos_Aires')
  returning * into v_old_spectator;
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, valid_from, valid_until, gate_code,
                              credential_label, credential_scopes, bundle_id, is_primary_credential)
  values ('TCK-BND-0005', v_order, v_event.id, v_type.id, 'Sol', '30111103', 0, 'pagada', 'first_entry_day',
          (v_today - 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
          (v_today + 2)::timestamp at time zone 'America/Argentina/Buenos_Aires', 'BND-2AF',
          'ENTRENADOR', array['athletes_coaches'], v_bundle_old, false)
  returning * into v_old_coach;

  -- Juego 3: para probar el cambio de día del juego entero.
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, valid_from, valid_until, gate_code,
                              credential_label, credential_scopes, bundle_id, is_primary_credential)
  values ('TCK-BND-0006', v_order, v_event.id, v_type.id, 'Lu', '30111104', 25000, 'pagada', 'first_entry_day',
          (v_today - 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
          (v_today + 2)::timestamp at time zone 'America/Argentina/Buenos_Aires', 'BND-2AG',
          'Espectador', array['gate_tickets'], v_bundle_pick, true)
  returning * into v_pick_spectator;
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, valid_from, valid_until, gate_code,
                              credential_label, credential_scopes, bundle_id, is_primary_credential)
  values ('TCK-BND-0007', v_order, v_event.id, v_type.id, 'Lu', '30111104', 0, 'pagada', 'first_entry_day',
          (v_today - 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
          (v_today + 2)::timestamp at time zone 'America/Argentina/Buenos_Aires', 'BND-2AH',
          'ENTRENADOR', array['athletes_coaches'], v_bundle_pick, false)
  returning * into v_pick_coach;

  -- 1. Se escanea SÓLO el espectador: el día queda fijado también en el QR de
  --    entrenador (foto incluida, que es lo que leen la billetera y Node).
  perform public.staff_check_in_ticket(v_spectator.qr_token, 'Tribuna', 'staff:test', 'gate_tickets');
  select * into v_coach from public.tickets where id = v_coach.id;
  if v_coach.access_activated_at is null then
    raise exception '1. el ingreso del espectador no fijó el día del QR de entrenador';
  end if;
  if v_coach.valid_from <> v_today::timestamp at time zone 'America/Argentina/Buenos_Aires'
     or v_coach.valid_until <> (v_today + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires' then
    raise exception '1. la foto del QR de entrenador no quedó en hoy: % → %', v_coach.valid_from, v_coach.valid_until;
  end if;
  if (select access_activated_at from public.tickets where id = v_other.id) is not null then
    raise exception '1. se trabó el día de OTRA persona de la misma orden';
  end if;

  -- 2. Ese mismo día el QR de entrenador sigue vigente y entra una vez en su puesto.
  select * into v_row from plu_private.resolve_ticket_type_access_window(v_coach.id, now());
  if v_row.validity_status <> 'valid' or v_row.access_window_key <> 'event_day:' || v_today::text then
    raise exception '2. el QR de entrenador tendría que valer hoy: % %', v_row.validity_status, v_row.access_window_key;
  end if;
  perform public.staff_check_in_ticket(v_coach.qr_token, 'Entrada en calor', 'staff:test', 'athletes_coaches');

  -- 3. Cada QR entra una sola vez por día: re-escanear el mismo no pasa.
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_coach.qr_token, 'Entrada en calor', 'staff:test', 'athletes_coaches');
  exception when sqlstate 'PLU06' then
    v_failed := true;
  end;
  if not v_failed then raise exception '3. el QR de entrenador entró dos veces el mismo día'; end if;

  -- 4. Al día siguiente ninguno de los dos abre.
  select * into v_row from plu_private.resolve_ticket_type_access_window(v_spectator.id, now() + interval '1 day');
  if v_row.validity_status <> 'expired' then
    raise exception '4. mañana el espectador tendría que estar vencido, quedó %', v_row.validity_status;
  end if;
  select * into v_row from plu_private.resolve_ticket_type_access_window(v_coach.id, now() + interval '1 day');
  if v_row.validity_status <> 'expired' then
    raise exception '4. mañana el entrenador tendría que estar vencido, quedó %', v_row.validity_status;
  end if;

  -- 5. Juego con el espectador usado ayer y el entrenador "olvidado", con la
  --    foto del entrenador sin trabar (como un dato previo a esta migración):
  --    la puerta lee el día del juego, así que hoy no entra igual.
  select * into v_row from plu_private.resolve_ticket_type_access_window(v_old_coach.id, now());
  if v_row.validity_status <> 'expired' then
    raise exception '5. el QR de entrenador de un juego usado ayer tendría que estar vencido, quedó %', v_row.validity_status;
  end if;
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_old_coach.qr_token, 'Entrada en calor', 'staff:test', 'athletes_coaches');
  exception when sqlstate 'PLU15' then
    v_failed := true;
  end;
  if not v_failed then raise exception '5. un QR de entrenador entró al día siguiente del ingreso del espectador'; end if;

  -- 6. Cambio de día desde "Mis entradas": mueve las dos credenciales.
  v_result := public.buyer_change_ticket_day(v_pick_coach.id, v_day_tomorrow, 'athlete', v_athlete::text, 0,
    ((v_today - 2)::timestamp + interval '12 hours') at time zone 'America/Argentina/Buenos_Aires');
  if (v_result ->> 'credentials')::int <> 2 then
    raise exception '6. el cambio de día movió % credenciales, no 2', v_result ->> 'credentials';
  end if;
  select * into v_pick_spectator from public.tickets where id = v_pick_spectator.id;
  if v_pick_spectator.chosen_event_day_id is distinct from v_day_tomorrow then
    raise exception '6. el espectador no quedó en el día elegido desde el QR de entrenador';
  end if;
  select * into v_row from plu_private.resolve_ticket_type_access_window(v_pick_spectator.id, now());
  if v_row.validity_status <> 'upcoming' then
    raise exception '6. con mañana elegido, hoy el espectador tendría que estar "upcoming", quedó %', v_row.validity_status;
  end if;

  -- 7. El juego 1 ya entró: no se puede cambiar el día desde ninguna credencial.
  v_failed := false;
  begin
    perform public.buyer_change_ticket_day(v_coach.id, v_day_tomorrow, 'athlete', v_athlete::text, 0,
      ((v_today - 2)::timestamp + interval '12 hours') at time zone 'America/Argentina/Buenos_Aires');
  exception when sqlstate 'PLU05' then
    v_failed := true;
  end;
  if not v_failed then raise exception '7. se cambió el día de un juego que ya ingresó'; end if;

  -- 8. Trazabilidad: escaneando el QR de entrenador, la puerta ve el juego
  --    entero — 2 QRs, día fijado hoy, fijado por el espectador en Tribuna.
  v_result := plu_private.get_ticket_by_qr_token(v_coach.qr_token) -> 'bundle';
  if (v_result ->> 'size')::int <> 2 then
    raise exception '8. el juego tendría que tener 2 QRs: %', v_result;
  end if;
  if v_result ->> 'lockedDay' <> v_today::text then
    raise exception '8. el día fijado no es hoy: %', v_result ->> 'lockedDay';
  end if;
  if v_result -> 'firstEntry' ->> 'label' <> 'Espectador' or v_result -> 'firstEntry' ->> 'gate' <> 'Tribuna' then
    raise exception '8. el primer ingreso no es el del espectador en Tribuna: %', v_result -> 'firstEntry';
  end if;
  if jsonb_array_length(v_result -> 'credentials') <> 2
     or exists (select 1 from jsonb_array_elements(v_result -> 'credentials') c where c ->> 'lastEntryAt' is null) then
    raise exception '8. las dos credenciales tendrían que figurar con su ingreso: %', v_result -> 'credentials';
  end if;
  if (select count(*) from jsonb_array_elements(v_result -> 'credentials') c where (c ->> 'current')::boolean) <> 1 then
    raise exception '8. la credencial escaneada tendría que estar marcada como la actual';
  end if;
  if plu_private.get_ticket_by_qr_token(v_other.qr_token) -> 'bundle' <> 'null'::jsonb then
    raise exception '8. una entrada de un solo QR no tendría que traer juego';
  end if;

  -- 9. Red de seguridad: un UPDATE suelto sobre UNA credencial (otra función,
  --    un snippet, el editor SQL) arrastra a la otra del juego.
  update public.tickets set chosen_event_day_id = v_day_yesterday where id = v_pick_coach.id;
  if (select chosen_event_day_id from public.tickets where id = v_pick_spectator.id) is distinct from v_day_yesterday then
    raise exception '9. elegir el día en una credencial no movió la otra';
  end if;
  update public.tickets set access_activated_at = now() where id = v_pick_spectator.id;
  select * into v_pick_coach from public.tickets where id = v_pick_coach.id;
  if v_pick_coach.access_activated_at is null
     or v_pick_coach.valid_until <> (v_today + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires' then
    raise exception '9. fijar el día en una credencial no fijó la otra';
  end if;

  -- 10. Un tipo con dos credenciales no puede emitir una fila suelta, sin juego.
  insert into public.ticket_type_credentials (ticket_type_id, label, zone_scopes, sort_order) values
    (v_type.id, 'Espectador', array['gate_tickets'], 0),
    (v_type.id, 'ENTRENADOR', array['athletes_coaches'], 1);
  v_failed := false;
  begin
    insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                                unit_price, status, qr_validity_mode, gate_code, credential_label)
    values ('TCK-BND-0099', v_order, v_event.id, v_type.id, 'Suelta', '30111199', 25000, 'pagada',
            'first_entry_day', 'BND-2AZ', 'ENTRENADOR');
  exception when sqlstate 'PLU01' then
    v_failed := true;
  end;
  if not v_failed then raise exception '10. se emitió una credencial de entrenador sin juego'; end if;

  -- 11. La excepción de acceso de staff abre el juego entero, y al sacarla
  --     se cierra para todos: un QR de la entrada no queda habilitado solo.
  v_result := public.staff_set_ticket_access_override(v_old_coach.id, true, now() - interval '1 hour',
    now() + interval '1 hour', 'staff:test');
  if (v_result ->> 'credentials')::int <> 2 then
    raise exception '11. la excepción tendría que abrir los 2 QRs, abrió %', v_result ->> 'credentials';
  end if;
  select * into v_row from plu_private.resolve_ticket_type_access_window(v_old_spectator.id, now());
  if v_row.validity_status <> 'valid' then
    raise exception '11. con la excepción, el espectador del juego tendría que valer, quedó %', v_row.validity_status;
  end if;
  perform public.staff_set_ticket_access_override(v_old_spectator.id, false, null, null, 'staff:test');
  if exists (select 1 from public.tickets where bundle_id = v_bundle_old and access_override_enabled) then
    raise exception '11. sacar la excepción dejó un QR del juego habilitado';
  end if;

  raise notice 'OK: juego de 1 día — un escaneo fija el día de ambos QRs, el otro entra ese día, ninguno al siguiente, el cambio de día mueve el juego, la puerta ve el juego, un UPDATE suelto no lo separa y no se emite un QR suelto.';
end;
$flow$;

rollback;
