-- Un QR por entrenador (13/12/2026).
--
-- Hasta acá el pase de entrenador emitía dos QRs (Espectador = puerta general,
-- ENTRENADOR = entrada en calor) y la gente creía que eran uno por día. Desde
-- ahora el pase puede ser UNA credencial con las dos zonas
-- (credential_scopes = {gate_tickets, athletes_coaches}):
--
--  1. Puerta general: una vez por persona y por jornada, como siempre
--     (unicidad check_ins (ticket_id, access_window_key) + la regla del juego
--     de 20280115 / 20280123).
--  2. Entrada en calor: una vez por jornada con el MISMO QR, aunque ya haya
--     entrado por la puerta general. Ese ingreso se guarda con la clave
--     'warmup:' || <clave de la jornada>, la misma convención que el
--     competidor (plu_private.warmup_access_window_key, 20271204100000).
--
-- Por qué en la clave y no en una columna o un índice nuevo: el índice único
-- (ticket_id, access_window_key) ya separa los dos ingresos sin tocar datos
-- ni índices, y el resto del sistema (billetera, planilla de puerta, lista
-- sin señal, motor de acreditación) ya distingue 'warmup:' como "no es la
-- puerta".
--
-- Un juego de VARIAS credenciales sigue siendo una persona en la puerta
-- general, con el lado seguro de 20280123: el ingreso al calor de OTRA
-- credencial del juego que también abre la puerta cuenta como que la persona
-- ya pasó (ticket_bundle_sibling_entry mira la clave de la jornada y su
-- 'warmup:'). Es el estado de producción del 13/12 (Espectador y ENTRENADOR
-- con las dos zonas): si el ENTRENADOR entró al calor, el Espectador no pasa
-- por la puerta como otra persona. Lo que cambia es que esa misma persona
-- ahora sí entra por la puerta con el QR que usó en el calor (antes la clave
-- era la misma y rebotaba con "ya fue utilizada"). En el pase de un solo QR
-- no hay otra credencial: el calor no le gasta la puerta.
--
-- Lo que no cambia: una credencial de una sola zona (Espectador, Entrada
-- general, el ENTRENADOR de los pases de dos QRs) sigue con la clave de
-- siempre; lo ya emitido entra igual. Los ingresos ya registrados no se
-- tocan. El competidor (staff_check_in_registration) no cambia.
--
-- Cuerpos copiados de su última definición (20280115100000); los cambios
-- están marcados con "13/12".

-- ── Clave del ingreso según la zona ────────────────────────────────────────

create or replace function plu_private.ticket_zone_window_key(
  p_scopes text[], p_zone_scope text, p_window_key text
)
returns text
language sql
immutable
as $$
  select case
    when p_window_key is not null
      and p_zone_scope = 'athletes_coaches'
      and 'gate_tickets' = any(coalesce(p_scopes, array['gate_tickets']))
      and 'athletes_coaches' = any(coalesce(p_scopes, array['gate_tickets']))
    then 'warmup:' || p_window_key
    else p_window_key
  end
$$;

revoke all on function plu_private.ticket_zone_window_key(text[], text, text) from public, anon, authenticated;

-- ── Ingreso de otra credencial del juego en la misma ventana ───────────────
-- Cuerpo de 20280123100000. 13/12: también el ingreso al calor ('warmup:' ||
-- clave) de otra credencial del juego que abre la puerta general. Sólo esas
-- tienen ingresos 'warmup:' de entrada (ticket_zone_window_key).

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
   -- 10/12: sólo una credencial que abre la puerta general cuenta como que la
   -- persona ya pasó por ahí.
   and 'gate_tickets' = any(coalesce(s.credential_scopes, array['gate_tickets']))
  join public.check_ins c
    on c.ticket_id = s.id
   and c.access_window_key in (p_window_key, 'warmup:' || p_window_key)
  where t.id = p_ticket_id
  order by c.scanned_at
  limit 1
$$;

revoke all on function plu_private.ticket_bundle_sibling_entry(uuid, text) from public, anon, authenticated;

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
  v_window_key text;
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

  -- 13/12: el ingreso a la entrada en calor de una credencial que también abre
  -- la puerta general se guarda con su propia clave (warmup:<jornada>). Así la
  -- unicidad (entrada, clave) da un ingreso por zona y por jornada, y el de la
  -- puerta sigue siendo uno por persona.
  v_window_key := plu_private.ticket_zone_window_key(
    v_ticket.credential_scopes, p_zone_scope, v_access.access_window_key);

  begin
    insert into public.check_ins(event_id, attendee_kind, ticket_id, gate, scanned_by_label, access_window_key)
    values (v_ticket.event_id, 'spectator', v_ticket.id, nullif(trim(p_gate), ''), left(p_actor, 200), v_window_key)
    returning * into v_checkin;
  exception when unique_violation then
    raise exception 'Esta entrada ya fue utilizada para esta jornada.' using errcode = 'PLU06';
  end;
  insert into public.domain_audit_logs(action, entity_type, entity_id, actor_type, actor_id, metadata)
  values ('ticket.checked_in', 'ticket', v_ticket.id::text, 'staff', p_actor,
    jsonb_build_object('accessWindowKey', v_window_key, 'zoneScope', p_zone_scope, 'validFrom', v_access.valid_from,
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
  v_window_key text;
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

  -- 13/12: misma clave por zona que el ingreso normal.
  v_window_key := plu_private.ticket_zone_window_key(
    v_ticket.credential_scopes, p_zone_scope, v_access.access_window_key);

  begin
    insert into public.check_ins(event_id, attendee_kind, ticket_id, gate, scanned_by_label, access_window_key)
    values (
      v_ticket.event_id,
      'spectator',
      v_ticket.id,
      nullif(trim(p_gate), ''),
      left(coalesce(p_actor, ''), 200),
      v_window_key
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
      'accessWindowKey', v_window_key,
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
    if position('ticket_zone_window_key' in v_def) = 0 then
      raise exception '% no separa el ingreso a la entrada en calor.', v_name;
    end if;
  end loop;
  if (select count(*) from regexp_matches(
        pg_get_functiondef('public.staff_check_in_ticket(uuid,text,text,text)'::regprocedure), 'PLU05', 'g')) <> 1 then
    raise exception 'PLU05 debe quedar exclusivo del rechazo por falta de pago.';
  end if;
  if plu_private.ticket_zone_window_key(array['gate_tickets','athletes_coaches'], 'athletes_coaches', 'event_day:2026-12-13')
      is distinct from 'warmup:event_day:2026-12-13'
    or plu_private.ticket_zone_window_key(array['gate_tickets','athletes_coaches'], 'gate_tickets', 'once_total')
      is distinct from 'once_total'
    or plu_private.ticket_zone_window_key(array['gate_tickets','athletes_coaches'], null, 'once_total')
      is distinct from 'once_total'
    or plu_private.ticket_zone_window_key(array['athletes_coaches'], 'athletes_coaches', 'once_total')
      is distinct from 'once_total'
  then
    raise exception 'ticket_zone_window_key no da la clave esperada.';
  end if;
  v_def := pg_get_functiondef('plu_private.ticket_bundle_sibling_entry(uuid, text)'::regprocedure);
  if position('gate_tickets' in v_def) = 0 or position('''warmup:'' || p_window_key' in v_def) = 0 then
    raise exception 'ticket_bundle_sibling_entry no cuenta el ingreso al calor de otra credencial de puerta.';
  end if;
  if has_function_privilege('anon', 'plu_private.ticket_bundle_sibling_entry(uuid, text)', 'execute')
    or has_function_privilege('authenticated', 'plu_private.ticket_bundle_sibling_entry(uuid, text)', 'execute')
  then
    raise exception 'ticket_bundle_sibling_entry no puede quedar expuesta.';
  end if;
  if has_function_privilege('anon', 'plu_private.ticket_zone_window_key(text[],text,text)', 'execute')
    or has_function_privilege('authenticated', 'plu_private.ticket_zone_window_key(text[],text,text)', 'execute')
  then
    raise exception 'ticket_zone_window_key no puede quedar expuesta.';
  end if;
end
$verification$;
