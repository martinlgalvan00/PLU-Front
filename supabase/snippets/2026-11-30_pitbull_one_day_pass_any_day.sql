-- Corrección de datos, Pitbull Classic 2026 (12 y 13 de diciembre).
--
-- "PÚBLICO GENERAL 1 DÍA" y "ENTRENADOR 1 DÍA" prometen "sea día 1 o día 2",
-- pero quedaron con vigencia por jornadas y sólo el Día 1 marcado. Resultado:
-- el domingo la puerta los rechaza y la billetera esconde el QR como vencido.
--
-- Pasan a "el día del primer ingreso" (first_entry_day, 20271110120000) con
-- las dos jornadas: vale cualquiera y el primer escaneo traba ese día.
--
-- La puerta resuelve con el TIPO, pero la billetera usa la foto que guardó
-- cada entrada al venderse (qr_validity_mode / valid_from / valid_until). Por
-- eso también se reescribe la foto de las entradas ya emitidas que todavía no
-- entraron. `updated_at` se toca en las dos tablas para que los teléfonos de
-- puerta bajen la lista nueva (staff_get_event_checkin_allowlist_revision).
--
-- No es una migración: es un arreglo puntual de datos. Idempotente. Aborta si
-- no encuentra exactamente dos tipos de un día y dos jornadas.

do $fix$
declare
  v_event uuid;
  v_types uuid[];
  v_days uuid[];
  v_first date;
  v_last date;
  v_types_updated int;
  v_tickets_updated int;
begin
  select id into v_event from public.events where slug = 'pitbull-classic-2026';
  if v_event is null then
    raise exception 'No existe el evento pitbull-classic-2026.';
  end if;

  select array_agg(id order by sort_order) into v_types
  from public.ticket_types
  where event_id = v_event
    and (name like 'PÚBLICO GENERAL 1 DÍA%' or name like 'ENTRENADOR 1 DÍA%');
  if coalesce(array_length(v_types, 1), 0) <> 2 then
    raise exception 'Se esperaban 2 tipos de 1 día y hay %.', coalesce(array_length(v_types, 1), 0);
  end if;

  select array_agg(id order by day_index), min(date), max(date)
    into v_days, v_first, v_last
  from public.event_days
  where event_id = v_event;
  if coalesce(array_length(v_days, 1), 0) <> 2 or v_first is null or v_last is null then
    raise exception 'Se esperaban 2 jornadas con fecha.';
  end if;

  insert into public.ticket_type_days (ticket_type_id, event_day_id)
  select type_id, day_id
  from unnest(v_types) as type_id
  cross join unnest(v_days) as day_id
  on conflict do nothing;

  update public.ticket_types
  set qr_validity_mode = 'first_entry_day',
      access_usage_mode = 'once_total',
      valid_from = null,
      valid_until = null,
      qr_validity_duration_minutes = null,
      updated_at = now()
  where id = any(v_types);
  get diagnostics v_types_updated = row_count;

  update public.tickets
  set qr_validity_mode = 'first_entry_day',
      qr_validity_duration_minutes = null,
      valid_from = v_first::timestamp at time zone 'America/Argentina/Buenos_Aires',
      valid_until = (v_last + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
      updated_at = now()
  where ticket_type_id = any(v_types)
    and access_activated_at is null
    and not coalesce(access_override_enabled, false);
  get diagnostics v_tickets_updated = row_count;

  insert into public.domain_audit_logs (action, entity_type, entity_id, actor_type, actor_id, metadata)
  values (
    'event.ticket_one_day_pass_any_day',
    'event',
    v_event::text,
    'system',
    'data-fix-2026-11-30',
    jsonb_build_object('ticketTypes', v_types_updated, 'tickets', v_tickets_updated)
  );

  raise notice 'Tipos actualizados: %. Entradas reescritas: %.', v_types_updated, v_tickets_updated;
end;
$fix$;
