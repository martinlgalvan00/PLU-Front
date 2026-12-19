-- El ENTRENADOR entra por la puerta general con su credencial Espectador
-- (pedido del usuario, 12/12/2026, día 1 del Pitbull).
--
-- Un pase "Entrenador" emite dos QRs en un mismo juego: Espectador (puerta
-- general) y ENTRENADOR (entrada en calor). Desde 20280115 el juego es UNA
-- persona en la puerta general. Aun así, el ENTRENADOR mostrado en la puerta
-- general rebotaba con PLU16 y la persona quedaba trabada hasta encontrar el
-- otro QR en el teléfono.
--
-- Desde ahora, en la puerta general (p_zone_scope = 'gate_tickets'), una
-- credencial que no la abre pero cuyo juego tiene otra credencial que sí la
-- abre (mismo bundle_id y ticket_type_id) entra A TRAVÉS de esa hermana: todas
-- las validaciones (pago, vigencia, día del pase de 1 día, ya entró hoy) y el
-- check_in corren sobre la hermana, como si se hubiera escaneado su QR.
--
-- La redirección se decide ANTES de validar o activar la credencial
-- escaneada: así la escaneada no arranca vigencia ni traba nada por su cuenta.
--
-- Contrato del resultado: `ticket` sigue siendo la credencial ESCANEADA.
-- staff_accredit (20280103100000) compara su qr_token y su
-- credential_generation con lo escaneado y, si difieren, levanta PLUE2 y
-- deshace el ingreso; por eso no se toca. La hermana viaja aparte:
-- admittedVia = 'bundle_sibling', admittedTicketId, admittedCredentialLabel.
--
-- Sin zona del puesto (panel) o en cualquier otra zona, todo sigue igual.
-- Cuerpo copiado de su última definición (20280131100000, un QR por
-- entrenador: clave del ingreso por zona); los cambios están marcados con
-- "12/12". plu_private.ticket_bundle_sibling_entry y ticket_zone_window_key
-- vigentes son las de 20280131100000 y no cambian.

-- ── Hermana del juego que abre la puerta general ───────────────────────────

create or replace function plu_private.ticket_bundle_gate_sibling(p_ticket_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select s.id
  from public.tickets t
  join public.tickets s
    on t.bundle_id is not null
   and s.bundle_id = t.bundle_id
   and s.ticket_type_id = t.ticket_type_id
   and s.id <> t.id
  where t.id = p_ticket_id
    and 'gate_tickets' = any(coalesce(nullif(s.credential_scopes, '{}'), array['gate_tickets']))
  order by s.is_primary_credential desc, s.credential_label, s.id
  limit 1
$$;

revoke all on function plu_private.ticket_bundle_gate_sibling(uuid) from public, anon, authenticated;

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
  v_scanned public.tickets;
  v_type public.ticket_types;
  v_access record;
  v_checkin public.check_ins;
  v_sibling record;
  v_gate_sibling uuid;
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

  -- 12/12: en la puerta general, la credencial que no la abre entra con la
  -- hermana del juego que sí la abre. lock_ticket_bundle ya bloqueó el juego
  -- entero. Desde acá todo corre sobre la hermana; la escaneada no cambia.
  if p_zone_scope = 'gate_tickets'
    and not ('gate_tickets' = any(coalesce(nullif(v_ticket.credential_scopes, '{}'), array['gate_tickets'])))
  then
    v_gate_sibling := plu_private.ticket_bundle_gate_sibling(v_ticket.id);
    if v_gate_sibling is not null then
      v_scanned := v_ticket;
      select * into v_ticket from public.tickets where id = v_gate_sibling;
    end if;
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
      'lockedCredentials', v_locked)
    -- 12/12: qué credencial se escaneó cuando entró con la hermana.
    || case when v_scanned.id is not null
         then jsonb_build_object('admittedVia', 'bundle_sibling', 'scannedTicketId', v_scanned.id)
         else '{}'::jsonb end);

  -- 12/12: `ticket` es la escaneada (staff_accredit la compara); la hermana
  -- con la que entró va aparte.
  if v_scanned.id is not null then
    return jsonb_build_object(
      'ticket', to_jsonb(v_scanned),
      'checkIn', to_jsonb(v_checkin),
      'admittedVia', 'bundle_sibling',
      'admittedTicketId', v_ticket.id,
      'admittedCredentialLabel', v_ticket.credential_label);
  end if;
  return jsonb_build_object('ticket', to_jsonb(v_ticket), 'checkIn', to_jsonb(v_checkin));
end;
$$;

revoke all on function public.staff_check_in_ticket(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.staff_check_in_ticket(uuid, text, text, text)
  to service_role;
