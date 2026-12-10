-- Pase de 1 día con dos QRs (Espectador + ENTRENADOR): son UNA entrada para
-- UN día. El primer escaneo de cualquiera de los dos fija el día de los dos;
-- nunca puede usarse uno el día 1 y el otro el día 2. Contra las RPC reales,
-- en una transacción con rollback.
--
--   docker exec -i supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/ticket_bundle_no_split_days.sql
--
-- staff_check_in_ticket usa el reloj real: "ayer" se simula como lo hace la
-- puerta con un ingreso sin señal sincronizado al día siguiente
-- (staff_lock_ticket_day_from_paper con la hora del escaneo).

begin;

do $flow$
declare
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_yesterday_at timestamptz := ((v_today - 1)::timestamp + interval '20 hours') at time zone 'America/Argentina/Buenos_Aires';
  v_event public.events;
  v_type public.ticket_types;
  v_order uuid;
  v_day_yesterday uuid;
  v_day_today uuid;
  v_day_tomorrow uuid;
  v_spec public.tickets;
  v_coach public.tickets;
  v_row record;
  v_lock jsonb;
  v_failed text;
  v_bundle char;
begin
  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, rules)
  values ('test-no-split-days', 'Evento de prueba', 'Sede', 'CABA', now() - interval '1 day',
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
  insert into public.ticket_orders (event_id, amount, status) values (v_event.id, 100000, 'aprobado')
  returning id into v_order;

  -- Juegos F, G, H, J: Espectador (puerta general) + ENTRENADOR (entrada en calor).
  foreach v_bundle in array array['f', 'g', 'h', 'j'] loop
    insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                                unit_price, status, qr_validity_mode, gate_code,
                                credential_label, credential_scopes, bundle_id, is_primary_credential)
    values
      ('TCK-NSD-' || upper(v_bundle) || '1', v_order, v_event.id, v_type.id, 'Persona ' || v_bundle, '3033300' || ascii(v_bundle) % 10,
       25000, 'pagada', 'first_entry_day', 'NS' || upper(v_bundle) || '-AAA',
       'Espectador', array['gate_tickets'], ('00000000-0000-4000-8000-0000000000' || lpad(to_hex(ascii(v_bundle)), 2, '0'))::uuid, true),
      ('TCK-NSD-' || upper(v_bundle) || '2', v_order, v_event.id, v_type.id, 'Persona ' || v_bundle, '3033300' || ascii(v_bundle) % 10,
       0, 'pagada', 'first_entry_day', 'NS' || upper(v_bundle) || '-AAB',
       'ENTRENADOR', array['athletes_coaches'], ('00000000-0000-4000-8000-0000000000' || lpad(to_hex(ascii(v_bundle)), 2, '0'))::uuid, false);
  end loop;

  -- 1. Juego F: el Espectador entra hoy por la puerta. El ENTRENADOR queda
  --    vigente HOY (una vez, en la entrada en calor) y mañana ninguno abre.
  select * into v_spec from public.tickets where ticket_code = 'TCK-NSD-F1';
  select * into v_coach from public.tickets where ticket_code = 'TCK-NSD-F2';
  perform public.staff_check_in_ticket(v_spec.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  select * into v_row from plu_private.resolve_ticket_type_access_window(v_coach.id, now());
  if v_row.validity_status <> 'valid' then
    raise exception '1. hoy el ENTRENADOR tendría que estar vigente, quedó %', v_row.validity_status;
  end if;
  perform public.staff_check_in_ticket(v_coach.qr_token, 'Entrada en calor', 'staff:test', 'athletes_coaches');
  select * into v_row from plu_private.resolve_ticket_type_access_window(v_coach.id, now() + interval '1 day');
  if v_row.validity_status <> 'expired' then
    raise exception '1. mañana el ENTRENADOR tendría que estar vencido, quedó %', v_row.validity_status;
  end if;
  select * into v_row from plu_private.resolve_ticket_type_access_window(v_spec.id, now() + interval '1 day');
  if v_row.validity_status <> 'expired' then
    raise exception '1. mañana el Espectador tendría que estar vencido, quedó %', v_row.validity_status;
  end if;

  -- 2. Juego G: entra primero el ENTRENADOR (entrada en calor). El día queda
  --    fijado hoy para los dos: mañana el Espectador no abre.
  select * into v_spec from public.tickets where ticket_code = 'TCK-NSD-G1';
  select * into v_coach from public.tickets where ticket_code = 'TCK-NSD-G2';
  perform public.staff_check_in_ticket(v_coach.qr_token, 'Entrada en calor', 'staff:test', 'athletes_coaches');
  select * into v_row from plu_private.resolve_ticket_type_access_window(v_spec.id, now() + interval '1 day');
  if v_row.validity_status <> 'expired' then
    raise exception '2. mañana el Espectador de un juego usado hoy tendría que estar vencido, quedó %', v_row.validity_status;
  end if;

  -- 3. Juego H: AYER el Espectador entró sin señal; la cola sube hoy. No se
  --    acredita hoy (PLU17), pero el día del juego queda en ayer: hoy el
  --    ENTRENADOR no abre, ni el Espectador en otro puesto.
  select * into v_spec from public.tickets where ticket_code = 'TCK-NSD-H1';
  select * into v_coach from public.tickets where ticket_code = 'TCK-NSD-H2';
  v_lock := public.staff_lock_ticket_day_from_paper(v_spec.id, v_yesterday_at, 'staff:test', 'Sin señal station:x');
  if (v_lock ->> 'locked')::int <> 2 then
    raise exception '3. el ingreso sin señal de ayer tendría que trabar las 2 credenciales, trabó %', v_lock;
  end if;
  v_failed := null;
  begin
    perform public.staff_check_in_ticket(v_coach.qr_token, 'Entrada en calor', 'staff:test', 'athletes_coaches');
  exception when others then v_failed := sqlstate;
  end;
  if v_failed is distinct from 'PLU15' then
    raise exception '3. hoy el ENTRENADOR de un juego usado ayer tendría que rebotar (PLU15), dio %', coalesce(v_failed, 'ENTRÓ');
  end if;
  v_failed := null;
  begin
    perform public.staff_check_in_ticket(v_spec.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  exception when others then v_failed := sqlstate;
  end;
  if v_failed is distinct from 'PLU15' then
    raise exception '3. hoy el Espectador usado ayer tendría que rebotar (PLU15), dio %', coalesce(v_failed, 'ENTRÓ');
  end if;

  -- 4. Juego J, al revés: AYER el ENTRENADOR entró sin señal. Hoy el
  --    Espectador no abre la puerta.
  select * into v_spec from public.tickets where ticket_code = 'TCK-NSD-J1';
  select * into v_coach from public.tickets where ticket_code = 'TCK-NSD-J2';
  v_lock := public.staff_lock_ticket_day_from_paper(v_coach.id, v_yesterday_at, 'staff:test', 'Sin señal station:y');
  if (v_lock ->> 'locked')::int <> 2 then
    raise exception '4. el ingreso sin señal de ayer tendría que trabar las 2 credenciales, trabó %', v_lock;
  end if;
  v_failed := null;
  begin
    perform public.staff_check_in_ticket(v_spec.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  exception when others then v_failed := sqlstate;
  end;
  if v_failed is distinct from 'PLU15' then
    raise exception '4. hoy el Espectador de un juego usado ayer tendría que rebotar (PLU15), dio %', coalesce(v_failed, 'ENTRÓ');
  end if;

  -- 5. Un segundo aviso de ayer sobre un juego ya trabado no lo mueve.
  v_lock := public.staff_lock_ticket_day_from_paper(v_spec.id, v_yesterday_at, 'staff:test', 'Sin señal station:y');
  if v_lock ->> 'reason' <> 'already_locked' then
    raise exception '5. un juego ya trabado no se vuelve a trabar, dio %', v_lock;
  end if;

  raise notice 'OK: un pase de 1 día con dos QRs no se puede usar en dos días';
end $flow$;

rollback;
