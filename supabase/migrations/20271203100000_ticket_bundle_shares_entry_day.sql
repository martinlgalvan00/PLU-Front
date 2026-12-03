-- Las credenciales de una misma compra comparten el día del pase de 1 día.
--
-- Un tipo con dos credenciales (Espectador + ENTRENADOR, 20261107100000) emite
-- dos filas de `tickets` con el mismo `bundle_id`: dos QRs, UNA entrada. Con
-- `first_entry_day` (20271110120000) el día lo trababa el primer ingreso, pero
-- POR FILA: si en la puerta se escaneaba sólo el QR de espectador el sábado,
-- el de entrenador seguía "sin usar" y abría el domingo. Lo mismo con el cambio
-- de día desde "Mis entradas" (20271201100000): movía una sola credencial y
-- dejaba la otra en el día viejo. Una entrada de un día terminaba valiendo dos.
--
-- Desde acá la unidad es el juego (`bundle_id`), no la fila:
--
--  * resolve_ticket_type_access_window lee el día trabado y el día elegido del
--    JUEGO: el primer ingreso de cualquiera de sus credenciales fija el día de
--    todas. Así la regla vale aunque alguna fila no se haya actualizado.
--  * staff_check_in_ticket / staff_force_check_in_ticket bloquean el juego
--    entero (en orden de id: dos puestos escaneando las dos credenciales a la
--    vez no se trancan entre sí) y, al trabar el día, escriben la foto
--    (`access_activated_at`, `valid_from/until`) en todas las credenciales.
--    La foto importa: la billetera y el pre-chequeo de Node la leen.
--  * Ese mismo día la otra credencial sigue entrando UNA vez en su puesto
--    (`check_ins` sigue siendo uno por credencial y jornada). Al día siguiente
--    ninguna de las dos abre.
--  * buyer_change_ticket_day mueve el juego entero, y se niega si cualquiera de
--    sus credenciales ya ingresó.
--  * Backfill: los juegos que ya hubieran quedado desparejos se alinean.

-- ── 1. El juego de una credencial ──────────────────────────────────────────
-- Mismo `bundle_id` y mismo tipo. Una fila sin `bundle_id` es su propio juego.

create or replace function plu_private.ticket_bundle_entry_day(p_ticket_id uuid)
returns table(activated_at timestamptz, chosen_event_day_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select
    min(s.access_activated_at),
    (array_agg(s.chosen_event_day_id order by s.is_primary_credential desc, s.created_at, s.id)
      filter (where s.chosen_event_day_id is not null))[1]
  from public.tickets t
  join public.tickets s
    on s.id = t.id
    or (t.bundle_id is not null and s.bundle_id = t.bundle_id and s.ticket_type_id = t.ticket_type_id)
  where t.id = p_ticket_id
$$;

-- Bloquea todas las credenciales del juego en orden de id y devuelve la pedida
-- ya bloqueada. Si dos puestos escanean las dos credenciales a la vez, el
-- segundo espera al primero y ve el día ya trabado.
create or replace function plu_private.lock_ticket_bundle(p_ticket_id uuid)
returns public.tickets
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bundle uuid;
  v_type uuid;
  v_ticket public.tickets;
begin
  select bundle_id, ticket_type_id into v_bundle, v_type
  from public.tickets where id = p_ticket_id;
  if not found then
    return null;
  end if;
  if v_bundle is not null then
    perform 1 from public.tickets
    where bundle_id = v_bundle and ticket_type_id = v_type
    order by id
    for update;
  end if;
  select * into v_ticket from public.tickets where id = p_ticket_id for update;
  return v_ticket;
end;
$$;

-- Traba el día del juego: todas las credenciales que todavía no tenían día
-- quedan en el del primer ingreso del juego (o en `p_now` si es el primero).
-- Devuelve cuántas credenciales quedaron trabadas con este llamado.
drop function if exists plu_private.lock_ticket_bundle_entry_day(uuid, timestamptz);
create function plu_private.lock_ticket_bundle_entry_day(p_ticket_id uuid, p_now timestamptz)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bundle uuid;
  v_type uuid;
  v_activated timestamptz;
  v_day date;
  v_locked int;
begin
  select bundle_id, ticket_type_id into v_bundle, v_type
  from public.tickets where id = p_ticket_id;
  if not found then
    return null;
  end if;

  select coalesce(b.activated_at, p_now) into v_activated
  from plu_private.ticket_bundle_entry_day(p_ticket_id) b;
  v_activated := coalesce(v_activated, p_now);
  v_day := (v_activated at time zone 'America/Argentina/Buenos_Aires')::date;

  update public.tickets s
  set access_activated_at = v_activated,
      valid_from = v_day::timestamp at time zone 'America/Argentina/Buenos_Aires',
      valid_until = (v_day + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
      updated_at = now()
  where (s.id = p_ticket_id or (v_bundle is not null and s.bundle_id = v_bundle and s.ticket_type_id = v_type))
    and s.access_activated_at is null;
  get diagnostics v_locked = row_count;

  return v_locked;
end;
$$;

revoke all on function plu_private.ticket_bundle_entry_day(uuid) from public, anon, authenticated;
revoke all on function plu_private.lock_ticket_bundle(uuid) from public, anon, authenticated;
revoke all on function plu_private.lock_ticket_bundle_entry_day(uuid, timestamptz) from public, anon, authenticated;

-- ── 1b. Red de seguridad en la tabla ───────────────────────────────────────
-- Las RPC de arriba ya mueven el juego entero. Esto es para lo que venga
-- después: cualquier UPDATE que fije el día o elija la jornada de UNA
-- credencial de un pase de 1 día arrastra a las demás del juego, aunque lo
-- escriba una función nueva, un snippet o alguien a mano en el editor SQL.

create or replace function plu_private.sync_ticket_bundle_entry_day()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mode text;
  v_day date;
begin
  -- Las actualizaciones que hace este mismo trigger no vuelven a dispararlo.
  if pg_trigger_depth() > 1 or new.bundle_id is null then
    return null;
  end if;
  select qr_validity_mode into v_mode from public.ticket_types where id = new.ticket_type_id;
  if v_mode is distinct from 'first_entry_day' then
    return null;
  end if;

  if new.access_activated_at is not null and old.access_activated_at is null then
    v_day := (new.access_activated_at at time zone 'America/Argentina/Buenos_Aires')::date;
    update public.tickets s
    set access_activated_at = new.access_activated_at,
        valid_from = v_day::timestamp at time zone 'America/Argentina/Buenos_Aires',
        valid_until = (v_day + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
        updated_at = now()
    where s.bundle_id = new.bundle_id and s.ticket_type_id = new.ticket_type_id
      and s.id <> new.id and s.access_activated_at is null;
  end if;

  if new.chosen_event_day_id is distinct from old.chosen_event_day_id and new.access_activated_at is null then
    update public.tickets s
    set chosen_event_day_id = new.chosen_event_day_id,
        valid_from = new.valid_from,
        valid_until = new.valid_until,
        updated_at = now()
    where s.bundle_id = new.bundle_id and s.ticket_type_id = new.ticket_type_id
      and s.id <> new.id and s.chosen_event_day_id is distinct from new.chosen_event_day_id;
  end if;

  return null;
end;
$$;

drop trigger if exists tickets_bundle_entry_day_sync on public.tickets;
create trigger tickets_bundle_entry_day_sync
  after update of access_activated_at, chosen_event_day_id on public.tickets
  for each row
  execute function plu_private.sync_ticket_bundle_entry_day();

-- Una entrada de un tipo con varias credenciales tiene que salir como juego:
-- sin `bundle_id` nada las une y cada QR viviría su propia vigencia. Las tres
-- vías de emisión (create_ticket_order_v2/v3 y staff_issue_guest_tickets) ya
-- lo ponen; esto frena a la próxima que se olvide.
create or replace function plu_private.assert_ticket_bundle_on_issue()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.bundle_id is null
     and (select count(*) from public.ticket_type_credentials c where c.ticket_type_id = new.ticket_type_id) > 1
  then
    raise exception 'Una entrada con varias credenciales tiene que emitirse como juego (falta bundle_id).'
      using errcode = 'PLU01';
  end if;
  return new;
end;
$$;

drop trigger if exists tickets_bundle_required on public.tickets;
create trigger tickets_bundle_required
  before insert on public.tickets
  for each row
  execute function plu_private.assert_ticket_bundle_on_issue();

revoke all on function plu_private.sync_ticket_bundle_entry_day() from public, anon, authenticated;
revoke all on function plu_private.assert_ticket_bundle_on_issue() from public, anon, authenticated;

-- ── 2. La puerta resuelve el día del juego ─────────────────────────────────

create or replace function plu_private.resolve_ticket_type_access_window(
  p_ticket_id uuid,
  p_now timestamptz default clock_timestamp()
)
returns table(
  valid_from timestamptz,
  valid_until timestamptz,
  access_window_key text,
  validity_status text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ticket public.tickets;
  v_type public.ticket_types;
  v_first date;
  v_last date;
  v_today date;
  v_locked_day date;
  v_chosen_day date;
  v_bundle_activated timestamptz;
  v_bundle_chosen uuid;
  v_from_event_days boolean := false;
begin
  select * into v_ticket from public.tickets where id = p_ticket_id;
  if not found then
    return;
  end if;
  select * into v_type from public.ticket_types where id = v_ticket.ticket_type_id;
  if not found then return; end if;

  if v_ticket.access_override_enabled then
    valid_from := v_ticket.access_override_valid_from;
    valid_until := v_ticket.access_override_valid_until;
    access_window_key := 'once_total';
  elsif v_type.qr_validity_mode = 'from_payment' then
    valid_from := v_ticket.access_activated_at;
    valid_until := case
      when v_ticket.access_activated_at is null then null
      else v_ticket.access_activated_at + make_interval(mins => v_type.qr_validity_duration_minutes)
    end;
    access_window_key := 'once_total';
  elsif v_type.qr_validity_mode = 'from_first_scan' then
    valid_from := v_ticket.access_activated_at;
    valid_until := case
      when v_ticket.access_activated_at is null then null
      else v_ticket.access_activated_at + make_interval(mins => v_type.qr_validity_duration_minutes)
    end;
    access_window_key := 'once_total';
  elsif v_type.qr_validity_mode = 'first_entry_day' then
    -- El día es del juego: el primer ingreso de cualquier credencial lo fija
    -- para todas, y la jornada elegida vale para todas.
    select b.activated_at, b.chosen_event_day_id
      into v_bundle_activated, v_bundle_chosen
    from plu_private.ticket_bundle_entry_day(v_ticket.id) b;

    if v_bundle_activated is not null then
      v_locked_day := (v_bundle_activated at time zone 'America/Argentina/Buenos_Aires')::date;
      valid_from := v_locked_day::timestamp at time zone 'America/Argentina/Buenos_Aires';
      valid_until := (v_locked_day + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires';
      access_window_key := 'event_day:' || v_locked_day::text;
    else
      -- Jornada elegida por el comprador: sólo abre ese día, y sólo si todavía
      -- pertenece al tipo (una jornada desvinculada deja de contar).
      select d.date into v_chosen_day
      from public.event_days d
      join public.ticket_type_days td on td.event_day_id = d.id and td.ticket_type_id = v_type.id
      where d.id = v_bundle_chosen;

      if v_chosen_day is not null then
        valid_from := v_chosen_day::timestamp at time zone 'America/Argentina/Buenos_Aires';
        valid_until := (v_chosen_day + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires';
        access_window_key := 'event_day:' || v_chosen_day::text;
      else
        v_from_event_days := true;
        select min(d.date), max(d.date)
          into v_first, v_last
        from public.ticket_type_days td
        join public.event_days d on d.id = td.event_day_id
        where td.ticket_type_id = v_type.id;
        valid_from := v_first::timestamp at time zone 'America/Argentina/Buenos_Aires';
        valid_until := (v_last + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires';
        v_today := p_now at time zone 'America/Argentina/Buenos_Aires';
        access_window_key := 'event_day:' || coalesce(v_today::text, 'unknown');
      end if;
    end if;
  elsif v_type.qr_validity_mode = 'fixed_window' then
    valid_from := v_type.valid_from;
    valid_until := v_type.valid_until;
    access_window_key := 'once_total';
  else
    v_from_event_days := true;
    select min(d.date), max(d.date)
      into v_first, v_last
    from public.ticket_type_days td
    join public.event_days d on d.id = td.event_day_id
    where td.ticket_type_id = v_type.id;

    valid_from := v_first::timestamp at time zone 'America/Argentina/Buenos_Aires';
    valid_until := (v_last + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires';
    v_today := p_now at time zone 'America/Argentina/Buenos_Aires';
    access_window_key := case
      when v_type.access_usage_mode = 'once_per_event_day'
        then 'event_day:' || coalesce(v_today::text, 'unknown')
      else 'once_total'
    end;
  end if;

  validity_status := case
    when valid_from is null or valid_until is null or valid_until <= valid_from then 'unknown'
    when p_now < valid_from then 'upcoming'
    when p_now >= valid_until then 'expired'
    when v_from_event_days and not exists (
      select 1 from public.ticket_type_days td
      join public.event_days d on d.id = td.event_day_id
      where td.ticket_type_id = v_type.id
        and d.date = (p_now at time zone 'America/Argentina/Buenos_Aires')::date
    ) then 'not_available_today'
    else 'valid'
  end;
  return next;
end;
$$;

-- ── 3. Canje en la puerta ──────────────────────────────────────────────────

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
  if v_ticket.status <> 'pagada' then raise exception 'Esta entrada no tiene el pago acreditado.' using errcode = 'PLU05'; end if;

  select * into v_type from public.ticket_types where id = v_ticket.ticket_type_id;
  if v_type.qr_validity_mode = 'from_first_scan' and v_ticket.access_activated_at is null then
    update public.tickets
    set access_activated_at = clock_timestamp()
    where id = v_ticket.id
    returning access_activated_at into v_ticket.access_activated_at;
  end if;

  select * into v_access from plu_private.resolve_ticket_type_access_window(v_ticket.id, clock_timestamp());
  if v_access.validity_status = 'upcoming' then raise exception 'Esta entrada todavía no está habilitada.' using errcode = 'PLU05'; end if;
  if v_access.validity_status = 'expired' then raise exception 'Esta entrada ya venció.' using errcode = 'PLU15'; end if;
  if v_access.validity_status = 'not_available_today' then raise exception 'Esta entrada no habilita el ingreso en la jornada de hoy.' using errcode = 'PLU05'; end if;
  if v_access.validity_status <> 'valid' then raise exception 'No se pudo resolver la vigencia de esta entrada.' using errcode = 'PLU05'; end if;

  -- Sólo después de saber que hoy es una jornada habilitada. Traba el día de
  -- TODO el juego, no sólo de esta credencial. Si el insert falla, la
  -- transacción deshace el trabado.
  if v_type.qr_validity_mode = 'first_entry_day' and v_ticket.access_activated_at is null then
    v_now := clock_timestamp();
    v_locked := plu_private.lock_ticket_bundle_entry_day(v_ticket.id, v_now);
    select * into v_ticket from public.tickets where id = v_ticket.id;
    select * into v_access from plu_private.resolve_ticket_type_access_window(v_ticket.id, v_now);
    if v_access.validity_status <> 'valid' then
      raise exception 'No se pudo trabar el día de esta credencial.' using errcode = 'PLU05';
    end if;
  end if;

  if p_zone_scope is not null and not (p_zone_scope = any(coalesce(v_ticket.credential_scopes, array['gate_tickets']))) then
    raise exception 'La credencial no habilita esta zona.' using errcode = 'PLU05';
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

-- ── 4. Cambio de día: el juego entero ──────────────────────────────────────

create or replace function public.buyer_change_ticket_day(
  p_ticket_id uuid,
  p_event_day_id uuid,
  p_account_kind text,
  p_account_id text,
  p_lead_days int default 7,
  p_now timestamptz default clock_timestamp()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.tickets;
  v_type public.ticket_types;
  v_order public.ticket_orders;
  v_day public.event_days;
  v_first date;
  v_deadline date;
  v_moved int;
  v_today date := (p_now at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  if p_account_kind not in ('athlete', 'staff') or nullif(p_account_id, '') is null then
    raise exception 'Cuenta inválida.' using errcode = 'PLU01';
  end if;

  v_ticket := plu_private.lock_ticket_bundle(p_ticket_id);
  if v_ticket.id is null then raise exception 'Entrada no encontrada.' using errcode = 'PLU02'; end if;

  select * into v_order from public.ticket_orders where id = v_ticket.order_id;
  if not found
     or not (
       (p_account_kind = 'athlete' and v_order.buyer_athlete_id::text = p_account_id)
       or (p_account_kind = 'staff' and v_order.buyer_staff_user_id::text = p_account_id)
     )
  then
    -- Misma respuesta que "no existe": no confirma entradas ajenas.
    raise exception 'Entrada no encontrada.' using errcode = 'PLU02';
  end if;

  if v_order.status <> 'aprobado' or v_ticket.status <> 'pagada' then
    raise exception 'Esta entrada no tiene el pago acreditado.' using errcode = 'PLU05';
  end if;
  -- Cualquier credencial del juego que ya entró fija el día de todas.
  if exists (
    select 1 from plu_private.ticket_bundle_entry_day(v_ticket.id) b where b.activated_at is not null
  ) then
    raise exception 'Esta entrada ya ingresó: el día quedó fijado.' using errcode = 'PLU05';
  end if;
  if exists (
    select 1 from public.tickets s
    where (s.id = v_ticket.id
           or (v_ticket.bundle_id is not null and s.bundle_id = v_ticket.bundle_id
               and s.ticket_type_id = v_ticket.ticket_type_id))
      and coalesce(s.access_override_enabled, false)
  ) then
    raise exception 'Esta entrada tiene una vigencia especial: pedí el cambio al organizador.' using errcode = 'PLU05';
  end if;

  select * into v_type from public.ticket_types where id = v_ticket.ticket_type_id;
  if not found or v_type.qr_validity_mode <> 'first_entry_day' then
    raise exception 'Esta entrada no es de un día a elección.' using errcode = 'PLU05';
  end if;

  select * into v_day
  from public.event_days d
  where d.id = p_event_day_id
    and exists (
      select 1 from public.ticket_type_days td
      where td.ticket_type_id = v_type.id and td.event_day_id = d.id
    );
  if not found then
    raise exception 'Ese día no está habilitado para esta entrada.' using errcode = 'PLU01';
  end if;

  select min(d.date) into v_first
  from public.ticket_type_days td
  join public.event_days d on d.id = td.event_day_id
  where td.ticket_type_id = v_type.id;
  v_deadline := v_first - greatest(coalesce(p_lead_days, 7), 0);
  if v_today > v_deadline then
    raise exception 'El cambio de día cerró el %.', to_char(v_deadline, 'DD/MM/YYYY')
      using errcode = 'PLU05';
  end if;

  update public.tickets s
  set chosen_event_day_id = v_day.id,
      valid_from = v_day.date::timestamp at time zone 'America/Argentina/Buenos_Aires',
      valid_until = (v_day.date + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
      updated_at = now()
  where s.id = v_ticket.id
     or (v_ticket.bundle_id is not null and s.bundle_id = v_ticket.bundle_id
         and s.ticket_type_id = v_ticket.ticket_type_id);
  get diagnostics v_moved = row_count;

  insert into public.domain_audit_logs(action, entity_type, entity_id, actor_type, actor_id, metadata)
  values (
    'ticket.day_changed', 'ticket', v_ticket.id::text, p_account_kind, p_account_id,
    jsonb_build_object('eventDayId', v_day.id, 'date', v_day.date, 'deadline', v_deadline,
      'bundleId', v_ticket.bundle_id, 'credentials', v_moved)
  );

  return jsonb_build_object(
    'ticketId', v_ticket.id,
    'eventDayId', v_day.id,
    'date', v_day.date,
    'label', v_day.label,
    'deadline', v_deadline,
    'credentials', v_moved
  );
end;
$$;

revoke all on function public.buyer_change_ticket_day(uuid, uuid, text, text, int, timestamptz)
  from public, anon, authenticated;
grant execute on function public.buyer_change_ticket_day(uuid, uuid, text, text, int, timestamptz)
  to service_role;

-- ── 4a. Excepción de acceso de staff: también el juego entero ──────────────
-- "Sólo para esta entrada" quiere decir sus N QRs: habilitar a mano sólo el de
-- espectador dejaba al entrenador entrando a la tribuna y rebotando en la
-- entrada en calor. Misma ventana para todas las credenciales del juego.

create or replace function public.staff_set_ticket_access_override(
  p_ticket_id uuid,
  p_enabled boolean,
  p_valid_from timestamptz default null,
  p_valid_until timestamptz default null,
  p_actor text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.tickets;
  v_count int;
begin
  if p_enabled and (p_valid_from is null or p_valid_until is null or p_valid_until <= p_valid_from) then
    raise exception 'La excepción de acceso necesita un inicio y un fin válidos.' using errcode = 'PLU01';
  end if;

  v_ticket := plu_private.lock_ticket_bundle(p_ticket_id);
  if v_ticket.id is null then raise exception 'Entrada no encontrada.' using errcode = 'PLU02'; end if;

  update public.tickets s
  set access_override_enabled = p_enabled,
      access_override_valid_from = case when p_enabled then p_valid_from else null end,
      access_override_valid_until = case when p_enabled then p_valid_until else null end,
      updated_at = now()
  where s.id = v_ticket.id
     or (v_ticket.bundle_id is not null and s.bundle_id = v_ticket.bundle_id
         and s.ticket_type_id = v_ticket.ticket_type_id);
  get diagnostics v_count = row_count;

  select * into v_ticket from public.tickets where id = v_ticket.id;
  insert into public.domain_audit_logs(action, entity_type, entity_id, actor_type, actor_id, metadata)
  values ('ticket.access_override_updated', 'ticket', v_ticket.id::text, 'staff', left(coalesce(p_actor, ''), 200),
    jsonb_build_object('enabled', p_enabled, 'validFrom', p_valid_from, 'validUntil', p_valid_until,
      'bundleId', v_ticket.bundle_id, 'credentials', v_count));
  return jsonb_build_object('ticket', to_jsonb(v_ticket), 'credentials', v_count);
end;
$$;

revoke all on function public.staff_set_ticket_access_override(uuid, boolean, timestamptz, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.staff_set_ticket_access_override(uuid, boolean, timestamptz, timestamptz, text)
  to service_role;

-- ── 4b. Trazabilidad en la puerta ─────────────────────────────────────────
-- Al escanear una credencial, seguridad ve el juego entero: cuántos QRs son,
-- qué día quedó fijado, con cuál se fijó (puesto y hora) y si el otro ya
-- entró. Sin nombres ni DNI: lo mismo que ya muestra la credencial escaneada.

create or replace function plu_private.get_ticket_by_qr_token(p_qr_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_result jsonb;
begin
  select jsonb_build_object(
    'ticket', jsonb_build_object(
      'id', t.id, 'ticket_code', t.ticket_code, 'qr_token', t.qr_token,
      'gate_code', t.gate_code,
      'event_id', t.event_id, 'attendee_name', t.attendee_name,
      'ticket_type_id', t.ticket_type_id, 'ticket_type_name', tt.name,
      'ticket_type_description', tt.description, 'addons', t.addons, 'status', t.status,
      'credential_label', coalesce(t.credential_label, 'Entrada general'),
      'credential_scopes', coalesce(t.credential_scopes, array['gate_tickets']),
      'access_usage_mode', tt.access_usage_mode,
      'qr_validity_mode', tt.qr_validity_mode,
      'bundle_id', t.bundle_id,
      'valid_from', w.valid_from, 'valid_until', w.valid_until,
      'validity_status', w.validity_status, 'access_window_key', w.access_window_key,
      'created_at', t.created_at, 'updated_at', t.updated_at
    ),
    'event', jsonb_build_object(
      'id', e.id, 'slug', e.slug, 'title', e.title, 'venue', e.venue,
      'location', e.location, 'starts_at', e.starts_at, 'ends_at', e.ends_at
    ),
    'checkIn', case when c.id is null then null else jsonb_build_object(
      'id', c.id, 'gate', c.gate, 'scanned_at', c.scanned_at
    ) end,
    'bundle', b.bundle
  ) into v_result
  from public.tickets t
  join public.events e on e.id = t.event_id
  join public.ticket_types tt on tt.id = t.ticket_type_id
  cross join lateral plu_private.resolve_ticket_type_access_window(t.id, clock_timestamp()) w
  left join lateral (
    select id, gate, scanned_at from public.check_ins
    where ticket_id = t.id and access_window_key = w.access_window_key
    order by scanned_at desc limit 1
  ) c on true
  left join lateral (
    select case when count(*) > 1 then jsonb_build_object(
      'size', count(*),
      'lockedDay', case when tt.qr_validity_mode = 'first_entry_day' and min(s.access_activated_at) is not null
        then ((min(s.access_activated_at) at time zone 'America/Argentina/Buenos_Aires')::date)::text end,
      'firstEntry', (
        select jsonb_build_object(
          'label', coalesce(fs.credential_label, 'Entrada general'),
          'gate', fc.gate, 'at', fc.scanned_at)
        from public.check_ins fc
        join public.tickets fs on fs.id = fc.ticket_id
        where fs.bundle_id = t.bundle_id and fs.ticket_type_id = t.ticket_type_id
        order by fc.scanned_at
        limit 1
      ),
      'credentials', jsonb_agg(jsonb_build_object(
        'label', coalesce(s.credential_label, 'Entrada general'),
        'current', s.id = t.id,
        'lastEntryAt', lc.scanned_at,
        'lastEntryGate', lc.gate
      ) order by s.is_primary_credential desc, s.created_at, s.id)
    ) end as bundle
    from public.tickets s
    left join lateral (
      select ci.scanned_at, ci.gate from public.check_ins ci
      where ci.ticket_id = s.id order by ci.scanned_at desc limit 1
    ) lc on true
    where t.bundle_id is not null and s.bundle_id = t.bundle_id and s.ticket_type_id = t.ticket_type_id
  ) b on true
  where t.qr_token = p_qr_token;
  if v_result is null then raise exception 'Entrada no encontrada.' using errcode = 'PLU02'; end if;
  return v_result;
end;
$$;

-- ── 5. Backfill: alinear los juegos que ya estuvieran desparejos ───────────

do $backfill$
declare
  v_locked int;
  v_chosen int;
begin
  -- Día ya trabado por alguna credencial: las que no entraron quedan en ese día.
  with bundles as (
    select t.bundle_id, t.ticket_type_id, min(t.access_activated_at) as activated_at
    from public.tickets t
    join public.ticket_types tt on tt.id = t.ticket_type_id
    where tt.qr_validity_mode = 'first_entry_day' and t.bundle_id is not null
    group by t.bundle_id, t.ticket_type_id
    having min(t.access_activated_at) is not null
       and count(*) filter (where t.access_activated_at is null) > 0
  )
  update public.tickets s
  set access_activated_at = b.activated_at,
      valid_from = ((b.activated_at at time zone 'America/Argentina/Buenos_Aires')::date)::timestamp
        at time zone 'America/Argentina/Buenos_Aires',
      valid_until = (((b.activated_at at time zone 'America/Argentina/Buenos_Aires')::date) + 1)::timestamp
        at time zone 'America/Argentina/Buenos_Aires',
      updated_at = now()
  from bundles b
  where s.bundle_id = b.bundle_id and s.ticket_type_id = b.ticket_type_id
    and s.access_activated_at is null;
  get diagnostics v_locked = row_count;

  -- Sin ingreso pero con día elegido en alguna credencial: todas en ese día
  -- (manda la credencial principal si hubiera dos elecciones distintas).
  with bundles as (
    select t.bundle_id, t.ticket_type_id,
      (array_agg(t.chosen_event_day_id order by t.is_primary_credential desc, t.created_at, t.id)
        filter (where t.chosen_event_day_id is not null))[1] as chosen_event_day_id
    from public.tickets t
    join public.ticket_types tt on tt.id = t.ticket_type_id
    where tt.qr_validity_mode = 'first_entry_day' and t.bundle_id is not null
    group by t.bundle_id, t.ticket_type_id
    having min(t.access_activated_at) is null
       and count(distinct t.chosen_event_day_id) filter (where t.chosen_event_day_id is not null) >= 1
  )
  update public.tickets s
  set chosen_event_day_id = b.chosen_event_day_id,
      valid_from = d.date::timestamp at time zone 'America/Argentina/Buenos_Aires',
      valid_until = (d.date + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires',
      updated_at = now()
  from bundles b
  join public.event_days d on d.id = b.chosen_event_day_id
  where s.bundle_id = b.bundle_id and s.ticket_type_id = b.ticket_type_id
    and s.chosen_event_day_id is distinct from b.chosen_event_day_id;
  get diagnostics v_chosen = row_count;

  raise notice 'Juegos de 1 día alineados: % credenciales con día trabado, % con día elegido.', v_locked, v_chosen;
end;
$backfill$;

do $verification$
begin
  if position('ticket_bundle_entry_day' in pg_get_functiondef(
    'plu_private.resolve_ticket_type_access_window(uuid,timestamptz)'::regprocedure
  )) = 0 then
    raise exception 'resolve_ticket_type_access_window no lee el día del juego.';
  end if;
  if position('lock_ticket_bundle_entry_day' in pg_get_functiondef(
    'public.staff_check_in_ticket(uuid,text,text,text)'::regprocedure
  )) = 0 then
    raise exception 'staff_check_in_ticket no traba el día del juego.';
  end if;
  if position('lock_ticket_bundle_entry_day' in pg_get_functiondef(
    'public.staff_force_check_in_ticket(uuid,text,text,text,text,text)'::regprocedure
  )) = 0 then
    raise exception 'staff_force_check_in_ticket no traba el día del juego.';
  end if;
  if to_regclass('public.tickets') is not null and not exists (
    select 1 from pg_trigger where tgname = 'tickets_bundle_entry_day_sync' and tgrelid = 'public.tickets'::regclass
  ) then
    raise exception 'Falta la red de seguridad tickets_bundle_entry_day_sync.';
  end if;
  -- Ningún juego de 1 día puede quedar desparejo después del backfill.
  if exists (
    select 1
    from public.tickets t
    join public.ticket_types tt on tt.id = t.ticket_type_id
    where tt.qr_validity_mode = 'first_entry_day' and t.bundle_id is not null
    group by t.bundle_id, t.ticket_type_id
    having (min(t.access_activated_at) is not null and count(*) filter (where t.access_activated_at is null) > 0)
        or (min(t.access_activated_at) is null
            and count(distinct t.chosen_event_day_id) filter (where t.chosen_event_day_id is not null) > 1)
  ) then
    raise exception 'Quedaron juegos de 1 día con credenciales en días distintos.';
  end if;
end;
$verification$;
