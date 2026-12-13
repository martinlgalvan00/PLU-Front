-- Reingreso del día (13/12/2026, Pitbull día 2).
--
-- En los dos días del Pitbull, 101 escaneos de atletas (y espectadores y
-- entrenadores) rebotaron con "ya usado": salían y volvían a entrar el mismo
-- día. La puerta tenía que derivarlos a la mesa o forzar el ingreso.
--
-- Desde acá, quien YA entró hoy por la puerta puede volver a entrar ese mismo
-- día: el puesto lo muestra en ámbar con la hora y la puerta del primer
-- ingreso y la identidad (foto del atleta; nombre y DNI enmascarado de la
-- entrada), y Seguridad confirma «Dejar reingresar».
--
-- Qué NO hace: no escribe otro check_in. Los conteos de "adentro", el cupo y
-- la unicidad (credencial, clave) quedan igual. El reingreso queda en
-- domain_audit_logs ('ticket.reentered' / 'registration.reentered') con quién,
-- cuándo y por qué puerta.
--
-- Reglas:
--  - Sólo en la puerta (puesto sin zona o de puerta general). El control de
--    ingreso y el pesaje ya pasan en verde a quien entró hoy; la entrada en
--    calor tiene su propio ingreso del día (20280131).
--  - Sólo si el ingreso es de HOY (fecha argentina) y la credencial sigue
--    vigente: el pase de 1 día usado ayer sigue rechazado (PLU15) y un ingreso
--    de otro día no habilita nada (PLU18).
--  - Reingresa la MISMA credencial que entró hoy por la puerta. El ingreso de
--    otra credencial del juego no habilita el reingreso de ésta: un juego es
--    una persona (20280115/20280131), y si la persona entró con el ENTRENADOR,
--    el Espectador sigue siendo «ya ingresó con su otra credencial» y no un
--    reingreso. Así el QR que sobra no le sirve a otra persona.
--  - Dos confirmaciones del mismo reingreso (doble toque, dos teléfonos) en
--    menos de un minuto quedan en un solo registro: se decide con el lock del
--    juego (entradas) o de la inscripción (atletas).

-- ── Ingreso de hoy por la puerta ───────────────────────────────────────────

create or replace function plu_private.ticket_gate_entry_today(p_ticket_id uuid)
returns table(check_in_id uuid, ticket_id uuid, scanned_at timestamptz, gate text, access_window_key text)
language sql
stable
security definer
set search_path = public
as $$
  -- Sólo los ingresos de ESTA credencial (no los de otra del juego) y por la
  -- puerta (no las claves 'warmup:' de la entrada en calor).
  select c.id, c.ticket_id, c.scanned_at, c.gate, c.access_window_key
  from public.check_ins c
  where c.ticket_id = p_ticket_id
    and c.access_window_key not like 'warmup:%'
    and (c.scanned_at at time zone 'America/Argentina/Buenos_Aires')::date = plu_private.argentina_today()
  order by c.scanned_at
  limit 1
$$;

revoke all on function plu_private.ticket_gate_entry_today(uuid) from public, anon, authenticated;

-- ── staff_reenter_ticket ───────────────────────────────────────────────────

create or replace function public.staff_reenter_ticket(
  p_qr_token uuid, p_gate text, p_actor text, p_zone_scope text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.tickets;
  v_ticket_id uuid;
  v_access record;
  v_entry record;
  v_gate text := nullif(trim(p_gate), '');
  v_at timestamptz;
  v_replayed boolean := false;
begin
  select id into v_ticket_id from public.tickets where qr_token = p_qr_token;
  if not found then raise exception 'Entrada no encontrada.' using errcode = 'PLU02'; end if;
  v_ticket := plu_private.lock_ticket_bundle(v_ticket_id);
  if v_ticket.id is null or v_ticket.qr_token is distinct from p_qr_token then
    raise exception 'Entrada no encontrada.' using errcode = 'PLU02';
  end if;
  if v_ticket.status <> 'pagada' then
    raise exception 'Esta entrada no tiene el pago acreditado.' using errcode = 'PLU05';
  end if;

  -- Sigue vigente hoy: el pase de 1 día que se usó ayer vence acá (PLU15).
  select * into v_access from plu_private.resolve_ticket_type_access_window(v_ticket.id, clock_timestamp());
  if v_access.validity_status = 'expired' then
    raise exception 'Esta entrada ya venció.' using errcode = 'PLU15';
  end if;
  if v_access.validity_status is distinct from 'valid' then
    raise exception 'Esta entrada no habilita el ingreso en la jornada de hoy.' using errcode = 'PLU14';
  end if;

  if p_zone_scope is not null and not (p_zone_scope = any(coalesce(v_ticket.credential_scopes, array['gate_tickets']))) then
    raise exception 'La credencial no habilita esta zona.' using errcode = 'PLU16';
  end if;
  if plu_private.ticket_effective_zone(v_ticket.credential_scopes, p_zone_scope) <> 'gate_tickets' then
    raise exception 'El reingreso es sólo por la puerta.' using errcode = 'PLU16';
  end if;

  select * into v_entry from plu_private.ticket_gate_entry_today(v_ticket.id);
  if not found then
    raise exception 'Esta entrada no ingresó hoy: no hay reingreso.' using errcode = 'PLU18';
  end if;

  select a.created_at into v_at
  from public.domain_audit_logs a
  where a.entity_type = 'ticket'
    and a.entity_id = v_ticket.id::text
    and a.action = 'ticket.reentered'
    and a.created_at > clock_timestamp() - interval '1 minute'
  order by a.created_at desc
  limit 1;
  v_replayed := found;

  if not v_replayed then
    insert into public.domain_audit_logs(action, entity_type, entity_id, actor_type, actor_id, metadata)
    values ('ticket.reentered', 'ticket', v_ticket.id::text, 'staff', left(coalesce(p_actor, ''), 200),
      jsonb_build_object(
        'gate', v_gate,
        'zoneScope', p_zone_scope,
        'eventId', v_ticket.event_id,
        'bundleId', v_ticket.bundle_id,
        'firstCheckInId', v_entry.check_in_id,
        'firstEntryAt', v_entry.scanned_at,
        'firstEntryGate', v_entry.gate
      ))
    returning created_at into v_at;
  end if;

  return jsonb_build_object(
    'reentry', jsonb_build_object('at', v_at, 'gate', v_gate, 'replayed', v_replayed),
    'checkIn', jsonb_build_object(
      'id', v_entry.check_in_id,
      'scanned_at', v_entry.scanned_at,
      'gate', v_entry.gate,
      'access_window_key', v_entry.access_window_key
    ),
    'ticket', jsonb_build_object('id', v_ticket.id, 'event_id', v_ticket.event_id)
  );
end;
$$;

revoke all on function public.staff_reenter_ticket(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.staff_reenter_ticket(uuid, text, text, text) to service_role;

-- ── staff_reenter_registration ─────────────────────────────────────────────

create or replace function public.staff_reenter_registration(
  p_registration_id uuid, p_gate text, p_actor text, p_zone_scope text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_registration public.event_registrations;
  v_door record;
  v_entry record;
  v_gate text := nullif(trim(p_gate), '');
  v_at timestamptz;
  v_replayed boolean := false;
begin
  select * into v_registration
  from public.event_registrations
  where id = p_registration_id
  for update;
  if not found then
    raise exception 'Inscripcion no encontrada.' using errcode = 'PLU02';
  end if;
  if v_registration.status <> 'confirmada' then
    raise exception 'La inscripcion no esta confirmada.' using errcode = 'PLU05';
  end if;

  select * into v_door from plu_private.event_competitor_door_window(v_registration.event_id);
  if v_door.valid_until is not null and clock_timestamp() >= v_door.valid_until then
    raise exception 'El torneo ya termino.' using errcode = 'PLU15';
  end if;

  if p_zone_scope is not null and p_zone_scope <> 'gate_tickets' then
    raise exception 'El reingreso es sólo por la puerta.' using errcode = 'PLU16';
  end if;

  select c.id, c.scanned_at, c.gate, c.access_window_key into v_entry
  from public.check_ins c
  where c.registration_id = v_registration.id
    and c.access_window_key not like 'warmup:%'
    and (c.scanned_at at time zone 'America/Argentina/Buenos_Aires')::date = plu_private.argentina_today()
  order by c.scanned_at
  limit 1;
  if not found then
    raise exception 'Este competidor no ingresó hoy: no hay reingreso.' using errcode = 'PLU18';
  end if;

  select a.created_at into v_at
  from public.domain_audit_logs a
  where a.entity_type = 'event_registration'
    and a.entity_id = v_registration.id::text
    and a.action = 'registration.reentered'
    and a.created_at > clock_timestamp() - interval '1 minute'
  order by a.created_at desc
  limit 1;
  v_replayed := found;

  if not v_replayed then
    insert into public.domain_audit_logs(action, entity_type, entity_id, actor_type, actor_id, metadata)
    values ('registration.reentered', 'event_registration', v_registration.id::text, 'staff',
      left(coalesce(p_actor, ''), 200),
      jsonb_build_object(
        'gate', v_gate,
        'zoneScope', p_zone_scope,
        'eventId', v_registration.event_id,
        'firstCheckInId', v_entry.id,
        'firstEntryAt', v_entry.scanned_at,
        'firstEntryGate', v_entry.gate
      ))
    returning created_at into v_at;
  end if;

  return jsonb_build_object(
    'reentry', jsonb_build_object('at', v_at, 'gate', v_gate, 'replayed', v_replayed),
    'checkIn', jsonb_build_object(
      'id', v_entry.id,
      'scanned_at', v_entry.scanned_at,
      'gate', v_entry.gate,
      'access_window_key', v_entry.access_window_key
    ),
    'registration', jsonb_build_object('id', v_registration.id, 'event_id', v_registration.event_id)
  );
end;
$$;

revoke all on function public.staff_reenter_registration(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.staff_reenter_registration(uuid, text, text, text) to service_role;

-- ── Verificación ───────────────────────────────────────────────────────────

do $verification$
declare
  v_name text;
begin
  foreach v_name in array array[
    'public.staff_reenter_ticket(uuid,text,text,text)',
    'public.staff_reenter_registration(uuid,text,text,text)',
    'plu_private.ticket_gate_entry_today(uuid)'
  ] loop
    if has_function_privilege('anon', v_name, 'execute')
      or has_function_privilege('authenticated', v_name, 'execute')
    then
      raise exception '% no puede quedar expuesta a anon/authenticated.', v_name;
    end if;
    -- El reingreso no escribe ingresos: los conteos no se inflan.
    if position('insert into public.check_ins' in pg_get_functiondef(v_name::regprocedure)) > 0 then
      raise exception '% no puede registrar un ingreso nuevo.', v_name;
    end if;
  end loop;
  if position('bundle_id' in pg_get_functiondef('plu_private.ticket_gate_entry_today(uuid)'::regprocedure)) > 0 then
    raise exception 'ticket_gate_entry_today no puede mirar otras credenciales del juego.';
  end if;
  if position('lock_ticket_bundle' in pg_get_functiondef('public.staff_reenter_ticket(uuid,text,text,text)'::regprocedure)) = 0 then
    raise exception 'staff_reenter_ticket tiene que decidir con el juego trabado.';
  end if;
end
$verification$;
