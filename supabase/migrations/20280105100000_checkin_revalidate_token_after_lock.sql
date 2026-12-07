-- Revocación vs. ingreso en vuelo (auditoría adversarial fase 04, 06/12/2026).
--
-- staff_check_in_ticket y staff_force_check_in_ticket buscan la entrada por
-- qr_token SIN lock y recién después toman lock_ticket_bundle. Si una
-- reemisión con rotación (staff_reissue_ticket_credential, p_rotate_legacy)
-- commiteaba en ese medio, el ingreso seguía con la fila ya rotada y admitía
-- el QR revocado (docs/ACCREDITATION_ENGINE.md §12.1, caos "interleave").
-- staff_accredit (el motor) ya lo cerraba; esto lo cierra para TODOS los
-- llamadores, incluido el camino sin Idempotency-Key, el papel y el puesto.
--
-- Cuerpos copiados textualmente de su última definición
-- (20271220100000 y 20271203100000); el único cambio es el chequeo del token
-- después del lock. Mismo contrato, mismos códigos.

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

    if v_type.qr_validity_mode = 'first_entry_day' and v_ticket.access_activated_at is null then
      v_now := clock_timestamp();
      v_locked := plu_private.lock_ticket_bundle_entry_day(v_ticket.id, v_now);
      select * into v_ticket from public.tickets where id = v_ticket.id;
      select * into v_access from plu_private.resolve_ticket_type_access_window(v_ticket.id, v_now);
    end if;
  end if;

  if p_force <> 'zone'
    and p_zone_scope is not null
    and not (p_zone_scope = any(coalesce(v_ticket.credential_scopes, array['gate_tickets'])))
  then
    raise exception 'La credencial no habilita esta zona.' using errcode = 'PLU16';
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
  end loop;
  if (select count(*) from regexp_matches(
        pg_get_functiondef('public.staff_check_in_ticket(uuid,text,text,text)'::regprocedure), 'PLU05', 'g')) <> 1 then
    raise exception 'PLU05 debe quedar exclusivo del rechazo por falta de pago.';
  end if;
end
$verification$;
