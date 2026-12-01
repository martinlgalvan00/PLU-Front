-- Cambio de día del pase de 1 día a elección (20271201100000) contra las RPC
-- reales. Corre dentro de una transacción y hace rollback.
--
--   docker cp supabase/tests/ticket_chosen_day_flow.sql supabase_db_PLU-Front:/tmp/t.sql
--   MSYS_NO_PATHCONV=1 docker exec supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/t.sql
--
-- El reloj de la regla de plazo se inyecta (p_now): no depende de la fecha de hoy.

begin;

do $flow$
declare
  v_event public.events;
  v_type public.ticket_types;
  v_other_type public.ticket_types;
  v_athlete uuid;
  v_stranger uuid;
  v_order uuid;
  v_ticket public.tickets;
  v_day1 uuid;
  v_day2 uuid;
  v_alien_day uuid;
  v_before timestamptz := timestamptz '2026-12-05 12:00:00-03';  -- último día: 12 - 7
  v_after timestamptz := timestamptz '2026-12-06 00:00:01-03';
  v_failed boolean;
  v_row record;
  v_result jsonb;
begin
  insert into public.athletes (full_name, email, document_id)
  values ('Compradora Prueba', 'chosen-day-buyer@example.test', '30999001') returning id into v_athlete;
  insert into public.athletes (full_name, email, document_id)
  values ('Otra Persona', 'chosen-day-stranger@example.test', '30999002') returning id into v_stranger;

  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, rules)
  values ('test-chosen-day', 'Evento de prueba', 'Sede', 'CABA', timestamptz '2026-12-12 10:00:00-03',
          timestamptz '2026-12-13 20:00:00-03', true, 'inscripcion_abierta', 'ARS', '{"ticketsEnabled": true}'::jsonb)
  returning * into v_event;

  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 0, 'Día 1', date '2026-12-12') returning id into v_day1;
  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 1, 'Día 2', date '2026-12-13') returning id into v_day2;
  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 2, 'Día 3', date '2026-12-14') returning id into v_alien_day;

  insert into public.ticket_types (event_id, name, price, quota, active, qr_validity_mode, access_usage_mode)
  values (v_event.id, 'Público 1 día', 17000, 50, true, 'first_entry_day', 'once_total')
  returning * into v_type;
  insert into public.ticket_type_days values (v_type.id, v_day1), (v_type.id, v_day2);

  insert into public.ticket_types (event_id, name, price, quota, active, qr_validity_mode, access_usage_mode)
  values (v_event.id, 'Ambos días', 25000, 50, true, 'event_days', 'once_total')
  returning * into v_other_type;
  insert into public.ticket_type_days values (v_other_type.id, v_day1), (v_other_type.id, v_day2);

  insert into public.ticket_orders (event_id, amount, status, buyer_athlete_id)
  values (v_event.id, 17000, 'aprobado', v_athlete) returning id into v_order;

  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode, valid_from, valid_until, gate_code)
  values ('TCK-CHD-0001', v_order, v_event.id, v_type.id, 'Ana', '30111001', 17000, 'pagada', 'first_entry_day',
          timestamptz '2026-12-12 00:00:00-03', timestamptz '2026-12-14 00:00:00-03', 'CHD-2AB')
  returning * into v_ticket;

  -- 1. Elegir el día 2 dentro del plazo: queda guardado y la ventana es ese día.
  v_result := public.buyer_change_ticket_day(v_ticket.id, v_day2, 'athlete', v_athlete::text, 7, v_before);
  select * into v_ticket from public.tickets where id = v_ticket.id;
  if v_ticket.chosen_event_day_id <> v_day2 then
    raise exception '1. no quedó la jornada elegida';
  end if;
  if v_ticket.valid_from <> timestamptz '2026-12-13 00:00:00-03'
     or v_ticket.valid_until <> timestamptz '2026-12-14 00:00:00-03' then
    raise exception '1. la foto de la entrada no es el día elegido: % → %', v_ticket.valid_from, v_ticket.valid_until;
  end if;

  -- 2. La puerta resuelve ese día (y sólo ese): el día 1 todavía no, el día 2 sí.
  select * into v_row from plu_private.resolve_ticket_type_access_window(v_ticket.id, timestamptz '2026-12-12 12:00:00-03');
  if v_row.validity_status <> 'upcoming' then
    raise exception '2. el día 1 tendría que estar "upcoming" con el día 2 elegido, quedó %', v_row.validity_status;
  end if;
  select * into v_row from plu_private.resolve_ticket_type_access_window(v_ticket.id, timestamptz '2026-12-13 12:00:00-03');
  if v_row.validity_status <> 'valid' or v_row.access_window_key <> 'event_day:2026-12-13' then
    raise exception '2. el día 2 elegido tendría que ser válido: % %', v_row.validity_status, v_row.access_window_key;
  end if;
  select * into v_row from plu_private.resolve_ticket_type_access_window(v_ticket.id, timestamptz '2026-12-14 12:00:00-03');
  if v_row.validity_status <> 'expired' then
    raise exception '2. pasado el día elegido tendría que estar vencida, quedó %', v_row.validity_status;
  end if;

  -- 3. Cambiar de nuevo (mismo plazo) vuelve al día 1.
  perform public.buyer_change_ticket_day(v_ticket.id, v_day1, 'athlete', v_athlete::text, 7, v_before);
  select * into v_row from plu_private.resolve_ticket_type_access_window(v_ticket.id, timestamptz '2026-12-12 12:00:00-03');
  if v_row.validity_status <> 'valid' or v_row.access_window_key <> 'event_day:2026-12-12' then
    raise exception '3. volver al día 1 no abrió el día 1: % %', v_row.validity_status, v_row.access_window_key;
  end if;

  -- 4. Pasado el plazo (7 días antes de la primera jornada) ya no se puede.
  v_failed := false;
  begin
    perform public.buyer_change_ticket_day(v_ticket.id, v_day2, 'athlete', v_athlete::text, 7, v_after);
  exception when sqlstate 'PLU05' then
    v_failed := true;
  end;
  if not v_failed then raise exception '4. se cambió el día fuera de plazo'; end if;

  -- 5. Otra cuenta no puede tocar la entrada, y no se entera de que existe.
  v_failed := false;
  begin
    perform public.buyer_change_ticket_day(v_ticket.id, v_day2, 'athlete', v_stranger::text, 7, v_before);
  exception when sqlstate 'PLU02' then
    v_failed := true;
  end;
  if not v_failed then raise exception '5. una cuenta ajena cambió el día'; end if;

  -- 6. Una jornada que no es del tipo no se acepta.
  v_failed := false;
  begin
    perform public.buyer_change_ticket_day(v_ticket.id, v_alien_day, 'athlete', v_athlete::text, 7, v_before);
  exception when sqlstate 'PLU01' then
    v_failed := true;
  end;
  if not v_failed then raise exception '6. se aceptó una jornada fuera del tipo'; end if;

  -- 7. Ya ingresó: el día quedó fijado.
  update public.tickets set access_activated_at = timestamptz '2026-12-12 15:00:00-03' where id = v_ticket.id;
  v_failed := false;
  begin
    perform public.buyer_change_ticket_day(v_ticket.id, v_day2, 'athlete', v_athlete::text, 7, v_before);
  exception when sqlstate 'PLU05' then
    v_failed := true;
  end;
  if not v_failed then raise exception '7. se cambió el día de una entrada ya usada'; end if;
  update public.tickets set access_activated_at = null where id = v_ticket.id;

  -- 8. Un pase que no es "1 día a elección" no se mueve.
  update public.tickets set ticket_type_id = v_other_type.id, qr_validity_mode = 'event_days' where id = v_ticket.id;
  v_failed := false;
  begin
    perform public.buyer_change_ticket_day(v_ticket.id, v_day2, 'athlete', v_athlete::text, 7, v_before);
  exception when sqlstate 'PLU05' then
    v_failed := true;
  end;
  if not v_failed then raise exception '8. se cambió el día de un pase de ambos días'; end if;

  raise notice 'OK: cambio de día — elige, la puerta lo respeta, cambia, cierra a los 7 días, no toca ajenas ni usadas.';
end;
$flow$;

rollback;
