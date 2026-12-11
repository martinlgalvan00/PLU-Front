-- Pedir chequeo ahora + telemetría (20280128100000). No deja datos.
--
--   1. Un pedido se guarda y el aviso no rompe el insert (sin Realtime, igual).
--   2. Un pedido es un registro: el servidor no lo edita ni lo borra.
--   3. La respuesta guarda errores y pedido; un número fuera de rango no entra.
--   4. Lo que el teléfono mandó (errores) no se reescribe.
--   5. Nadie fuera del servidor lee los pedidos.

begin;

do $request_flow$
declare
  v_event public.events;
  v_request uuid;
  v_pulse uuid := gen_random_uuid();
begin
  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, rules)
  values ('test-staff-pulse-request', 'Evento de prueba', 'Sede', 'CABA', now() - interval '1 hour',
          now() + interval '8 hours', true, 'inscripcion_abierta', 'ARS', '{}'::jsonb)
  returning * into v_event;

  -- 1.
  insert into public.event_staff_pulse_requests (event_id, requested_by, note)
  values (v_event.id, 'Org · org@plu.test', 'Arranca la tanda 3')
  returning id into v_request;

  begin
    insert into public.event_staff_pulse_requests (event_id, requested_by, note)
    values (v_event.id, 'Org', repeat('x', 201));
    raise exception 'FALLA: entró un motivo de más de 200 caracteres';
  exception when check_violation then null;
  end;

  -- 3.
  insert into public.event_staff_pulses (id, event_id, account_id, account_label, ok, status, client_errors, request_id)
  values (v_pulse, v_event.id, 'u1', 'Ana · ana@plu.test', true, 'ok', 2, v_request);

  begin
    insert into public.event_staff_pulses (id, event_id, account_id, account_label, ok, status, client_errors)
    values (gen_random_uuid(), v_event.id, 'u2', 'Beto', true, 'ok', -1);
    raise exception 'FALLA: entró una cantidad de errores negativa';
  exception when check_violation then null;
  end;

  if (select client_errors from public.event_staff_pulses where id = v_pulse) <> 2 then
    raise exception 'FALLA: no se guardaron los errores del teléfono';
  end if;
end
$request_flow$;

-- 2, 4 y 5: permisos.
do $request_grants$
begin
  if has_table_privilege('service_role', 'public.event_staff_pulse_requests', 'update')
    or has_table_privilege('service_role', 'public.event_staff_pulse_requests', 'delete') then
    raise exception 'FALLA: el servidor puede editar o borrar un pedido';
  end if;
  if has_column_privilege('service_role', 'public.event_staff_pulses', 'client_errors', 'update')
    or has_column_privilege('service_role', 'public.event_staff_pulses', 'request_id', 'update') then
    raise exception 'FALLA: se puede reescribir la telemetría de una respuesta';
  end if;
  if has_table_privilege('authenticated', 'public.event_staff_pulse_requests', 'select')
    or has_table_privilege('anon', 'public.event_staff_pulse_requests', 'select') then
    raise exception 'FALLA: los pedidos se leen fuera del servidor';
  end if;
end
$request_grants$;

rollback;
