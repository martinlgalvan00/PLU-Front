-- Un juego de credenciales es UNA persona en la puerta general (09/12/2026).
--
-- Decisión del usuario para el Pitbull: un pase "Entrenador" emite dos QRs
-- (Espectador = puerta general, ENTRENADOR = entrada en calor). Hasta acá cada
-- QR entraba una vez por jornada en su puesto, sin mirar al otro. Desde ahora:
--
--  1. Puerta general: si cualquier credencial del juego ya registró un ingreso
--     en la jornada, otra credencial del mismo juego no entra por la puerta
--     general (PLU06, "ya ingresó con su otra credencial"). Es la misma
--     persona: el segundo QR no deja pasar a nadie más. La entrada en calor y
--     las demás zonas siguen con su regla de siempre (una vez por QR y día).
--     Vale también para el ingreso forzado: forzar vigencia o zona no hace
--     entrar dos veces a la misma persona.
--
--  2. Ingreso forzado por vigencia (hallazgo H3 de docs/QR_LIFECYCLE_AUDIT.md):
--     en un pase de 1 día a elección ya traba el día del juego. Antes, el
--     ingreso forzado del sábado dejaba la entrada sin día y volvía a abrir el
--     domingo.
--
--  3. Planilla en papel digitalizada otro día (hallazgo H2): el tildado de
--     otra jornada sigue quedando a revisión, pero en un pase de 1 día traba
--     el día del juego en el día en que se tildó. Así el sábado marcado en
--     papel y cargado el domingo no deja entrar otra vez el domingo.
--     staff_lock_ticket_day_from_paper no inserta check_ins: sólo fija el día.
--
-- Cuerpos copiados de su última definición (20280105100000); los cambios
-- están marcados con "09/12".

-- ── Ingreso de otra credencial del juego en la misma ventana ───────────────

create or replace function plu_private.ticket_bundle_sibling_entry(p_ticket_id uuid, p_window_key text)
returns table(scanned_at timestamptz, gate text, credential_label text)
language sql
stable
security definer
set search_path = public
as $$
  select c.scanned_at, c.gate, s.credential_label
  from public.tickets t
  join public.tickets s
    on t.bundle_id is not null
   and s.bundle_id = t.bundle_id
   and s.ticket_type_id = t.ticket_type_id
   and s.id <> t.id
  join public.check_ins c
    on c.ticket_id = s.id
   and c.access_window_key = p_window_key
  where t.id = p_ticket_id
  order by c.scanned_at
  limit 1
$$;

revoke all on function plu_private.ticket_bundle_sibling_entry(uuid, text) from public, anon, authenticated;

-- Zona en la que cuenta un ingreso: la del puesto o, sin puesto asignado
-- (panel), la puerta general si la credencial la abre; si no, su primera zona.
create or replace function plu_private.ticket_effective_zone(p_scopes text[], p_zone_scope text)
returns text
language sql
immutable
as $$
  select coalesce(
    p_zone_scope,
    case
      when 'gate_tickets' = any(coalesce(p_scopes, array['gate_tickets'])) then 'gate_tickets'
      else (coalesce(p_scopes, array['gate_tickets']))[1]
    end
  )
$$;

revoke all on function plu_private.ticket_effective_zone(text[], text) from public, anon, authenticated;

-- ── staff_check_in_ticket ──────────────────────────────────────────────────

create or replace function public.staff_check_in_ticket(
  p_qr_token uuid, p_gate text, p_actor text, p_zone_scope text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.tickets;
  v_type public.ticket_types;
  v_access record;
  v_checkin public.check_ins;
  v_sibling record;
  v_ticket_id uuid;
  v_now timestamptz;
  v_locked int := 0;
begin
  select id into v_ticket_id from public.tickets where qr_token = p_qr_token;
  if not found then raise exception 'Entrada no encontrada.' using errcode = 'PLU02'; end if;
  v_ticket := plu_private.lock_ticket_bundle(v_ticket_id);
  if v_ticket.id is null then raise exception 'Entrada no encontrada.' using errcode = 'PLU02'; end if;
  -- El token se buscó sin lock. Si una reemisión con rotación commiteó
  -- mientras esperábamos el lock, el QR escaneado ya está revocado.
  if v_ticket.qr_token is distinct from p_qr_token then
    raise exception 'Entrada no encontrada.' using errcode = 'PLU02';
  end if;
  if v_ticket.status <> 'pagada' then raise exception 'Esta entrada no tiene el pago acreditado.' using errcode = 'PLU05'; end if;

  select * into v_type from public.ticket_types where id = v_ticket.ticket_type_id;
  if v_type.qr_validity_mode = 'from_first_scan' and v_ticket.access_activated_at is null then
    update public.tickets
    set access_activated_at = clock_timestamp()
    where id = v_ticket.id
    returning access_activated_at into v_ticket.access_activated_at;
  end if;

  select * into v_access from plu_private.resolve_ticket_type_access_window(v_ticket.id, clock_timestamp());
  if v_access.validity_status = 'upcoming' then raise exception 'Esta entrada todavía no está habilitada.' using errcode = 'PLU14'; end if;
  if v_access.validity_status = 'expired' then raise exception 'Esta entrada ya venció.' using errcode = 'PLU15'; end if;
  if v_access.validity_status = 'not_available_today' then raise exception 'Esta entrada no habilita el ingreso en la jornada de hoy.' using errcode = 'PLU14'; end if;
  if v_access.validity_status <> 'valid' then raise exception 'No se pudo resolver la vigencia de esta entrada.' using errcode = 'PLU14'; end if;

  -- Sólo después de saber que hoy es una jornada habilitada. Traba el día de
  -- TODO el juego, no sólo de esta credencial. Si el insert falla, la
  -- transacción deshace el trabado.
  if v_type.qr_validity_mode = 'first_entry_day' and v_ticket.access_activated_at is null then
    v_now := clock_timestamp();
    v_locked := plu_private.lock_ticket_bundle_entry_day(v_ticket.id, v_now);
    select * into v_ticket from public.tickets where id = v_ticket.id;
    select * into v_access from plu_private.resolve_ticket_type_access_window(v_ticket.id, v_now);
    if v_access.validity_status <> 'valid' then
      raise exception 'No se pudo trabar el día de esta credencial.' using errcode = 'PLU14';
    end if;
  end if;

  if p_zone_scope is not null and not (p_zone_scope = any(coalesce(v_ticket.credential_scopes, array['gate_tickets']))) then
    raise exception 'La credencial no habilita esta zona.' using errcode = 'PLU16';
  end if;

  -- 09/12: en la puerta general el juego es una persona. Si otra credencial
  -- ya entró en esta jornada, esta no deja pasar a nadie más.
  if plu_private.ticket_effective_zone(v_ticket.credential_scopes, p_zone_scope) = 'gate_tickets' then
    select * into v_sibling
    from plu_private.ticket_bundle_sibling_entry(v_ticket.id, v_access.access_window_key);
    if found then
      raise exception 'Esta persona ya ingresó con su credencial %.', coalesce(v_sibling.credential_label, 'de la misma compra')
        using errcode = 'PLU06';
    end if;
  end if;

  begin
    insert into public.check_ins(event_id, attendee_kind, ticket_id, gate, scanned_by_label, access_window_key)
    values (v_ticket.event_id, 'spectator', v_ticket.id, nullif(trim(p_gate), ''), left(p_actor, 200), v_access.access_window_key)
    returning * into v_checkin;
  exception when unique_violation then
    raise exception 'Esta entrada ya fue utilizada para esta jornada.' using errcode = 'PLU06';
  end;
  insert into public.domain_audit_logs(action, entity_type, entity_id, actor_type, actor_id, metadata)
  values ('ticket.checked_in', 'ticket', v_ticket.id::text, 'staff', p_actor,
    jsonb_build_object('accessWindowKey', v_access.access_window_key, 'validFrom', v_access.valid_from,
      'validUntil', v_access.valid_until, 'bundleId', v_ticket.bundle_id,
      'lockedCredentials', v_locked));
  return jsonb_build_object('ticket', to_jsonb(v_ticket), 'checkIn', to_jsonb(v_checkin));
end;
$$;

revoke all on function public.staff_check_in_ticket(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.staff_check_in_ticket(uuid, text, text, text)
  to service_role;

-- ── staff_force_check_in_ticket ────────────────────────────────────────────

create or replace function public.staff_force_check_in_ticket(
  p_qr_token uuid,
  p_gate text,
  p_actor text,
  p_zone_scope text,
  p_force text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.tickets;
  v_type public.ticket_types;
  v_access record;
  v_checkin public.check_ins;
  v_sibling record;
  v_reason text := left(btrim(coalesce(p_reason, '')), 500);
  v_ticket_id uuid;
  v_now timestamptz;
  v_locked int := 0;
begin
  if p_force not in ('validity', 'zone') then
    raise exception 'La excepción de ingreso es inválida.' using errcode = 'PLU01';
  end if;
  if char_length(v_reason) < 8 then
    raise exception 'El motivo de la excepción tiene que tener al menos 8 caracteres.' using errcode = 'PLU01';
  end if;

  select id into v_ticket_id from public.tickets where qr_token = p_qr_token;
  if not found then raise exception 'Entrada no encontrada.' using errcode = 'PLU02'; end if;
  v_ticket := plu_private.lock_ticket_bundle(v_ticket_id);
  if v_ticket.id is null then raise exception 'Entrada no encontrada.' using errcode = 'PLU02'; end if;
  -- El token se buscó sin lock. Si una reemisión con rotación commiteó
  -- mientras esperábamos el lock, el QR escaneado ya está revocado.
  if v_ticket.qr_token is distinct from p_qr_token then
    raise exception 'Entrada no encontrada.' using errcode = 'PLU02';
  end if;
  if v_ticket.status <> 'pagada' then
    raise exception 'Esta entrada no tiene el pago acreditado.' using errcode = 'PLU05';
  end if;

  select * into v_type from public.ticket_types where id = v_ticket.ticket_type_id;
  if v_type.qr_validity_mode = 'from_first_scan' and v_ticket.access_activated_at is null then
    update public.tickets
    set access_activated_at = clock_timestamp()
    where id = v_ticket.id
    returning access_activated_at into v_ticket.access_activated_at;
  end if;

  select * into v_access from plu_private.resolve_ticket_type_access_window(v_ticket.id, clock_timestamp());
  if p_force <> 'validity' then
    if v_access.validity_status = 'upcoming' then
      raise exception 'Esta entrada todavía no está habilitada.' using errcode = 'PLU14';
    end if;
    if v_access.validity_status = 'expired' then
      raise exception 'Esta entrada ya venció.' using errcode = 'PLU15';
    end if;
    if v_access.validity_status = 'not_available_today' then
      raise exception 'Esta entrada no habilita el ingreso en la jornada de hoy.' using errcode = 'PLU05';
    end if;
    if v_access.validity_status <> 'valid' then
      raise exception 'No se pudo resolver la vigencia de esta entrada.' using errcode = 'PLU05';
    end if;
  end if;

  -- 09/12 (H3): también el ingreso forzado por vigencia traba el día de un
  -- pase de 1 día. Sin esto, la entrada forzada el sábado seguía sin día y
  -- volvía a abrir el domingo. Con el día ya trabado no cambia nada.
  if v_type.qr_validity_mode = 'first_entry_day' and v_ticket.access_activated_at is null then
    v_now := clock_timestamp();
    v_locked := plu_private.lock_ticket_bundle_entry_day(v_ticket.id, v_now);
    select * into v_ticket from public.tickets where id = v_ticket.id;
    select * into v_access from plu_private.resolve_ticket_type_access_window(v_ticket.id, v_now);
  end if;

  if p_force <> 'zone'
    and p_zone_scope is not null
    and not (p_zone_scope = any(coalesce(v_ticket.credential_scopes, array['gate_tickets'])))
  then
    raise exception 'La credencial no habilita esta zona.' using errcode = 'PLU16';
  end if;

  -- 09/12: forzar no hace entrar dos veces a la misma persona por la puerta
  -- general.
  if plu_private.ticket_effective_zone(v_ticket.credential_scopes, p_zone_scope) = 'gate_tickets' then
    select * into v_sibling
    from plu_private.ticket_bundle_sibling_entry(v_ticket.id, v_access.access_window_key);
    if found then
      raise exception 'Esta persona ya ingresó con su credencial %.', coalesce(v_sibling.credential_label, 'de la misma compra')
        using errcode = 'PLU06';
    end if;
  end if;

  begin
    insert into public.check_ins(event_id, attendee_kind, ticket_id, gate, scanned_by_label, access_window_key)
    values (
      v_ticket.event_id,
      'spectator',
      v_ticket.id,
      nullif(trim(p_gate), ''),
      left(coalesce(p_actor, ''), 200),
      v_access.access_window_key
    )
    returning * into v_checkin;
  exception when unique_violation then
    raise exception 'Esta entrada ya fue utilizada para esta jornada.' using errcode = 'PLU06';
  end;

  insert into public.domain_audit_logs(action, entity_type, entity_id, actor_type, actor_id, metadata)
  values (
    'ticket.checked_in_override',
    'ticket',
    v_ticket.id::text,
    'staff',
    left(coalesce(p_actor, ''), 200),
    jsonb_build_object(
      'force', p_force,
      'reason', v_reason,
      'gate', nullif(trim(p_gate), ''),
      'zoneScope', p_zone_scope,
      'accessWindowKey', v_access.access_window_key,
      'validFrom', v_access.valid_from,
      'validUntil', v_access.valid_until,
      'bundleId', v_ticket.bundle_id,
      'lockedCredentials', v_locked
    )
  );

  return jsonb_build_object('ticket', to_jsonb(v_ticket), 'checkIn', to_jsonb(v_checkin));
end;
$$;

revoke all on function public.staff_force_check_in_ticket(uuid, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.staff_force_check_in_ticket(uuid, text, text, text, text, text)
  to service_role;

-- ── Planilla en papel de otra jornada: fija el día del pase de 1 día ───────

create or replace function public.staff_lock_ticket_day_from_paper(
  p_ticket_id uuid,
  p_marked_at timestamptz,
  p_actor text,
  p_list_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.tickets;
  v_type public.ticket_types;
  v_access record;
  v_locked int := 0;
begin
  if p_marked_at is null or p_marked_at > clock_timestamp() + interval '5 minutes' then
    raise exception 'La hora de la planilla es inválida.' using errcode = 'PLU01';
  end if;

  v_ticket := plu_private.lock_ticket_bundle(p_ticket_id);
  if v_ticket.id is null then raise exception 'Entrada no encontrada.' using errcode = 'PLU02'; end if;
  if v_ticket.status <> 'pagada' then
    return jsonb_build_object('locked', 0, 'reason', 'not_paid');
  end if;

  select * into v_type from public.ticket_types where id = v_ticket.ticket_type_id;
  if v_type.qr_validity_mode is distinct from 'first_entry_day' then
    return jsonb_build_object('locked', 0, 'reason', 'not_single_day');
  end if;
  if v_ticket.access_activated_at is not null then
    return jsonb_build_object('locked', 0, 'reason', 'already_locked',
      'activatedAt', v_ticket.access_activated_at);
  end if;

  -- El tildado sólo fija el día si ese día la entrada abría la puerta.
  select * into v_access from plu_private.resolve_ticket_type_access_window(v_ticket.id, p_marked_at);
  if v_access.validity_status is distinct from 'valid' then
    return jsonb_build_object('locked', 0, 'reason', 'not_valid_that_day');
  end if;

  v_locked := plu_private.lock_ticket_bundle_entry_day(v_ticket.id, p_marked_at);

  insert into public.domain_audit_logs(action, entity_type, entity_id, actor_type, actor_id, metadata)
  values ('ticket.day_locked_from_paper', 'ticket', v_ticket.id::text, 'staff', left(coalesce(p_actor, ''), 200),
    jsonb_build_object('markedAt', p_marked_at, 'listReference', left(coalesce(p_list_reference, ''), 80),
      'bundleId', v_ticket.bundle_id, 'lockedCredentials', v_locked));

  return jsonb_build_object('locked', v_locked, 'activatedAt', p_marked_at);
end;
$$;

revoke all on function public.staff_lock_ticket_day_from_paper(uuid, timestamptz, text, text)
  from public, anon, authenticated;
grant execute on function public.staff_lock_ticket_day_from_paper(uuid, timestamptz, text, text)
  to service_role;

do $verification$
declare
  v_name text;
  v_def text;
begin
  foreach v_name in array array[
    'public.staff_check_in_ticket(uuid,text,text,text)',
    'public.staff_force_check_in_ticket(uuid,text,text,text,text,text)'
  ] loop
    v_def := pg_get_functiondef(v_name::regprocedure);
    if position('v_ticket.qr_token is distinct from p_qr_token' in v_def) = 0 then
      raise exception '% no revalida el token después del lock.', v_name;
    end if;
    if position('lock_ticket_bundle_entry_day' in v_def) = 0 then
      raise exception '% perdió el trabado del día del juego.', v_name;
    end if;
    if position('ticket_bundle_sibling_entry' in v_def) = 0 then
      raise exception '% no controla el ingreso de la otra credencial del juego.', v_name;
    end if;
  end loop;
  if (select count(*) from regexp_matches(
        pg_get_functiondef('public.staff_check_in_ticket(uuid,text,text,text)'::regprocedure), 'PLU05', 'g')) <> 1 then
    raise exception 'PLU05 debe quedar exclusivo del rechazo por falta de pago.';
  end if;
end
$verification$;
