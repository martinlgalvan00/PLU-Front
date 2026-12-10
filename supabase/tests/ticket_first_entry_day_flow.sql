-- Pase de 1 día a elección (first_entry_day, 20271110120000) contra la RPC
-- real de la puerta. Es la regla que falló en Pitbull 2026: "1 DÍA, sea día 1
-- o día 2". Corre dentro de una transacción y hace rollback.
--
--   docker cp supabase/tests/ticket_first_entry_day_flow.sql supabase_db_PLU-Front:/tmp/t.sql
--   MSYS_NO_PATHCONV=1 docker exec supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/t.sql
--
-- staff_check_in_ticket usa el reloj real, así que las jornadas se arman
-- alrededor de hoy en Argentina.

begin;

do $flow$
declare
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_event public.events;
  v_type_now public.ticket_types;
  v_type_later public.ticket_types;
  v_order uuid;
  v_ticket public.tickets;
  v_later public.tickets;
  v_used public.tickets;
  v_day_yesterday uuid;
  v_day_today uuid;
  v_day_tomorrow uuid;
  v_day_after uuid;
  v_key text;
  v_failed boolean;
  v_state text;
begin
  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, rules)
  values ('test-first-entry', 'Evento de prueba', 'Sede', 'CABA', now() - interval '1 day',
          now() + interval '3 days', true, 'inscripcion_abierta', 'ARS', '{"ticketsEnabled": true}'::jsonb)
  returning * into v_event;

  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 0, 'Día 1', v_today - 1) returning id into v_day_yesterday;
  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 1, 'Día 2', v_today) returning id into v_day_today;
  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 2, 'Día 3', v_today + 1) returning id into v_day_tomorrow;
  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 3, 'Día 4', v_today + 2) returning id into v_day_after;

  -- "1 DÍA, sea día 1 o día 2": ayer y hoy.
  insert into public.ticket_types (event_id, name, price, quota, active, qr_validity_mode, access_usage_mode)
  values (v_event.id, 'Público 1 día', 17000, 50, true, 'first_entry_day', 'once_total')
  returning * into v_type_now;
  insert into public.ticket_type_days values (v_type_now.id, v_day_yesterday), (v_type_now.id, v_day_today);

  -- Un pase de 1 día que recién arranca mañana.
  insert into public.ticket_types (event_id, name, price, quota, active, qr_validity_mode, access_usage_mode)
  values (v_event.id, 'Público 1 día próximo', 17000, 50, true, 'first_entry_day', 'once_total')
  returning * into v_type_later;
  insert into public.ticket_type_days values (v_type_later.id, v_day_tomorrow), (v_type_later.id, v_day_after);

  insert into public.ticket_orders (event_id, amount, status) values (v_event.id, 51000, 'aprobado')
  returning id into v_order;

  -- La foto que guarda la venta: la ventana del tipo completa, sin trabar.
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, valid_from, valid_until, gate_code)
  values ('TCK-FED-0001', v_order, v_event.id, v_type_now.id, 'Ana Domingo', '30111001', 17000, 'pagada',
          'first_entry_day',
          (v_today - 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
          (v_today + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires', 'FED-2AB')
  returning * into v_ticket;
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, valid_from, valid_until, gate_code)
  values ('TCK-FED-0002', v_order, v_event.id, v_type_later.id, 'Beto Lunes', '30111002', 17000, 'pagada',
          'first_entry_day',
          (v_today + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
          (v_today + 3)::timestamp at time zone 'America/Argentina/Buenos_Aires', 'FED-2AC')
  returning * into v_later;
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, valid_from, valid_until, gate_code,
                              access_activated_at)
  values ('TCK-FED-0003', v_order, v_event.id, v_type_now.id, 'Caro Sábado', '30111003', 17000, 'pagada',
          'first_entry_day',
          (v_today - 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
          v_today::timestamp at time zone 'America/Argentina/Buenos_Aires', 'FED-2AD',
          ((v_today - 1)::timestamp + interval '15 hours') at time zone 'America/Argentina/Buenos_Aires')
  returning * into v_used;

  -- 1. Comprado "para el día 1", sin usar: el día 2 está vigente.
  select validity_status into v_state
  from plu_private.resolve_ticket_type_access_window(v_ticket.id, now());
  if v_state <> 'valid' then
    raise exception '1. un pase de 1 día sin usar tendría que valer hoy, quedó %', v_state;
  end if;

  -- 2. La puerta lo deja pasar y traba HOY.
  perform public.staff_check_in_ticket(v_ticket.qr_token, 'Puerta', 'staff:test', null);
  select * into v_ticket from public.tickets where id = v_ticket.id;
  if v_ticket.access_activated_at is null then
    raise exception '2. el primer ingreso no trabó el día';
  end if;
  if v_ticket.valid_from <> v_today::timestamp at time zone 'America/Argentina/Buenos_Aires'
     or v_ticket.valid_until <> (v_today + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires' then
    raise exception '2. la ventana trabada no es el día de hoy: % → %', v_ticket.valid_from, v_ticket.valid_until;
  end if;
  select access_window_key into v_key from public.check_ins where ticket_id = v_ticket.id;
  if v_key <> 'event_day:' || v_today::text then
    raise exception '2. el ingreso no quedó con la llave del día: %', v_key;
  end if;

  -- 3. El mismo día no vuelve a entrar.
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_ticket.qr_token, 'Puerta', 'staff:test', null);
  exception when sqlstate 'PLU06' then
    v_failed := true;
  end;
  if not v_failed then
    raise exception '3. un pase de 1 día entró dos veces el mismo día';
  end if;

  -- 4. Un pase cuyas jornadas arrancan mañana todavía no entra (y no se traba).
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_later.qr_token, 'Puerta', 'staff:test', null);
  -- "Todavía no habilitada" es PLU14; PLU05 quedó sólo para el pago sin acreditar.
  exception when sqlstate 'PLU14' then
    v_failed := true;
  end;
  if not v_failed then
    raise exception '4. un pase que arranca mañana entró hoy';
  end if;
  if (select access_activated_at from public.tickets where id = v_later.id) is not null then
    raise exception '4. un rechazo trabó el día igual';
  end if;

  -- 5. Trabado ayer: hoy está vencido aunque el tipo siga incluyendo hoy.
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_used.qr_token, 'Puerta', 'staff:test', null);
  exception when sqlstate 'PLU15' then
    v_failed := true;
  end;
  if not v_failed then
    raise exception '5. un pase trabado ayer volvió a entrar hoy';
  end if;

  raise notice 'OK: pase de 1 día a elección — vale cualquier jornada, traba el día, no repite, no adelanta, vence al día siguiente.';
end;
$flow$;

rollback;
