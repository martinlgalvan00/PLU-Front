-- Pulso del equipo (20280127100000). No deja datos.
--
-- Lo que la base tiene que garantizar aunque el servidor se equivoque:
--   1. Un "No" sin explicación no entra.
--   2. Un reintento con el mismo id choca (la API lo toma como ya recibido).
--   3. Lo que contestó la persona no se puede reescribir: solo el cierre.
--   4. Nadie fuera del servidor lee la tabla, y no se borra.
--   5. Un "Sí" no puede quedar como problema ni un problema cerrado sin quién.

begin;

do $pulse_flow$
declare
  v_event public.events;
  v_ok uuid := gen_random_uuid();
  v_issue uuid := gen_random_uuid();
  v_status text;
begin
  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, rules)
  values ('test-staff-pulse', 'Evento de prueba', 'Sede', 'CABA', now() - interval '1 hour',
          now() + interval '8 hours', true, 'inscripcion_abierta', 'ARS', '{}'::jsonb)
  returning * into v_event;

  insert into public.event_staff_pulses (id, event_id, account_id, account_label, ok, status)
  values (v_ok, v_event.id, 'u1', 'Ana · ana@plu.test', true, 'ok');

  insert into public.event_staff_pulses (id, event_id, account_id, account_label, ok, note, topics, status, pending_offline)
  values (v_issue, v_event.id, 'u2', 'Beto · beto@plu.test', false, 'Sin señal en calor', array['signal'], 'open', 3);

  -- 1. "No" sin explicación.
  begin
    insert into public.event_staff_pulses (id, event_id, account_id, account_label, ok, status)
    values (gen_random_uuid(), v_event.id, 'u3', 'Caro', false, 'open');
    raise exception 'FALLA: entró un No sin explicación';
  exception when check_violation then null;
  end;

  -- 2. Reintento con el mismo id.
  begin
    insert into public.event_staff_pulses (id, event_id, account_id, account_label, ok, status)
    values (v_ok, v_event.id, 'u1', 'Ana · ana@plu.test', true, 'ok');
    raise exception 'FALLA: el reintento duplicó la respuesta';
  exception when unique_violation then null;
  end;

  -- 5. Un Sí no es un problema; un cierre sin quién no vale.
  begin
    insert into public.event_staff_pulses (id, event_id, account_id, account_label, ok, status)
    values (gen_random_uuid(), v_event.id, 'u4', 'Dani', true, 'open');
    raise exception 'FALLA: un Sí quedó abierto como problema';
  exception when check_violation then null;
  end;
  begin
    update public.event_staff_pulses set status = 'resolved' where id = v_issue;
    raise exception 'FALLA: se cerró un problema sin quién ni cuándo';
  exception when check_violation then null;
  end;

  update public.event_staff_pulses
  set status = 'resolved', resolved_by = 'Org · org@plu.test', resolved_at = now(), resolution_note = 'Router nuevo'
  where id = v_issue;
  select status into v_status from public.event_staff_pulses where id = v_issue;
  if v_status <> 'resolved' then
    raise exception 'FALLA: el cierre no quedó (%)', v_status;
  end if;

  -- 4. Permisos.
  if has_table_privilege('authenticated', 'public.event_staff_pulses', 'select')
    or has_table_privilege('anon', 'public.event_staff_pulses', 'select') then
    raise exception 'FALLA: la tabla es legible desde el navegador';
  end if;
  if has_table_privilege('service_role', 'public.event_staff_pulses', 'delete') then
    raise exception 'FALLA: el servidor puede borrar respuestas';
  end if;
  -- 3. Lo contestado es evidencia: el servidor solo puede tocar el cierre.
  if has_column_privilege('service_role', 'public.event_staff_pulses', 'note', 'update')
    or has_column_privilege('service_role', 'public.event_staff_pulses', 'ok', 'update') then
    raise exception 'FALLA: el servidor puede reescribir lo que contestó la persona';
  end if;
  if not has_column_privilege('service_role', 'public.event_staff_pulses', 'status', 'update') then
    raise exception 'FALLA: el servidor no puede cerrar un problema';
  end if;

  raise notice 'staff_pulse_flow: OK';
end
$pulse_flow$;

rollback;
