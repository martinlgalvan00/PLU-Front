-- La credencial del competidor abre la puerta sólo en las fechas del torneo.
--
-- Una entrada de público tiene ventana (`valid_from` / `valid_until`, límite
-- superior exclusivo). La credencial del atleta no tenía ninguna:
-- `staff_check_in_registration` pedía inscripción confirmada, afiliación
-- vigente (si el evento la exige) y un ingreso por día, pero no miraba la
-- fecha. Con la inscripción confirmada, el QR abría la puerta una semana antes
-- o un mes después del torneo.
--
-- Ventana del competidor, en días de Argentina:
-- - desde las 00:00 del primer día del torneo (o del día del pesaje más
--   temprano, si una tanda pesa el día anterior),
-- - hasta el comienzo del día posterior al último (exclusivo, como las entradas).
-- Los días salen de `event_days.date`; sin días con fecha, de `events.starts_at`
-- / `ends_at`. Sin ninguna fecha no se restringe: no hay dato para negar (la
-- misma regla que la entrada en calor para quien no tiene día en la grilla).
--
-- `staff_check_in_registration` se re-emite desde el cuerpo vigente
-- (20271207100000) con un único agregado: el chequeo de ventana, con los mismos
-- códigos que las entradas (PLU14 todavía no, PLU15 ya terminó).

-- ---------------------------------------------------------------------------
-- 1. Ventana del competidor para un evento
-- ---------------------------------------------------------------------------

create or replace function plu_private.event_competitor_door_window(p_event_id uuid)
returns table (valid_from timestamptz, valid_until timestamptz, first_day date, last_day date)
language sql
stable
security definer
set search_path = public
as $$
  with days as (
    select min(d.date) as first_day, max(d.date) as last_day
    from public.event_days d
    where d.event_id = p_event_id and d.date is not null
  ),
  weigh as (
    select min((s.weigh_in_at at time zone 'America/Argentina/Buenos_Aires')::date) as first_weigh
    from public.event_sessions s
    where s.event_id = p_event_id and s.weigh_in_at is not null
  ),
  ev as (
    select
      (e.starts_at at time zone 'America/Argentina/Buenos_Aires')::date as start_day,
      (coalesce(e.ends_at, e.starts_at) at time zone 'America/Argentina/Buenos_Aires')::date as end_day
    from public.events e
    where e.id = p_event_id
  ),
  bounds as (
    -- `least` ignora los null: el pesaje sólo adelanta la apertura si existe.
    select
      least(coalesce(days.first_day, ev.start_day), weigh.first_weigh) as first_day,
      coalesce(days.last_day, ev.end_day) as last_day
    from ev cross join days cross join weigh
  )
  select
    case when b.first_day is null or b.last_day is null then null
      else b.first_day::timestamp at time zone 'America/Argentina/Buenos_Aires' end,
    case when b.first_day is null or b.last_day is null then null
      else (greatest(b.last_day, b.first_day) + 1)::timestamp
        at time zone 'America/Argentina/Buenos_Aires' end,
    b.first_day,
    b.last_day
  from bounds b;
$$;

revoke all on function plu_private.event_competitor_door_window(uuid)
  from public, anon, authenticated;
grant execute on function plu_private.event_competitor_door_window(uuid) to service_role;

-- La puerta la lee junto con la credencial (vía staff), para avisar antes de
-- tocar "Registrar ingreso". La barrera autoritativa es la del check-in.
create or replace function public.staff_registration_door_window(p_registration_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'valid_from', w.valid_from,
    'valid_until', w.valid_until,
    'first_day', w.first_day,
    'last_day', w.last_day
  )
  from public.event_registrations r
  cross join lateral plu_private.event_competitor_door_window(r.event_id) w
  where r.id = p_registration_id;
$$;

revoke all on function public.staff_registration_door_window(uuid) from public, anon, authenticated;
grant execute on function public.staff_registration_door_window(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Ingreso del competidor (cuerpo vigente de 20271207100000 + ventana)
-- ---------------------------------------------------------------------------

create or replace function public.staff_check_in_registration(
  p_registration_id uuid,
  p_gate text,
  p_actor text,
  p_zone_scope text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_registration public.event_registrations;
  v_event public.events;
  v_checkin public.check_ins;
  v_window text;
  v_warmup jsonb;
  v_is_warmup boolean := p_zone_scope = 'athletes_coaches';
  v_door record;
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

  select * into v_event from public.events where id = v_registration.event_id;

  -- competitor_door_window: fuera de las fechas del torneo la credencial no abre.
  select * into v_door from plu_private.event_competitor_door_window(v_event.id);
  if v_door.valid_from is not null and clock_timestamp() < v_door.valid_from then
    raise exception 'El torneo todavia no empezo: la credencial abre la puerta desde el %.',
      to_char(v_door.first_day, 'DD/MM')
      using errcode = 'PLU14';
  end if;
  if v_door.valid_until is not null and clock_timestamp() >= v_door.valid_until then
    raise exception 'El torneo ya termino: la credencial abrio la puerta hasta el %.',
      to_char(v_door.last_day, 'DD/MM')
      using errcode = 'PLU15';
  end if;

  if coalesce(v_event.requires_membership, true) and not exists (
    select 1
    from public.memberships m
    where m.athlete_id = v_registration.athlete_id
      and m.status = 'activa'
      and coalesce(m.start_date, plu_private.argentina_today()) <= plu_private.argentina_today()
      and coalesce(m.expiration_date, plu_private.argentina_today() - 1) >= plu_private.argentina_today()
  ) then
    raise exception 'La afiliacion esta vencida o inactiva.' using errcode = 'PLU05';
  end if;

  if v_is_warmup then
    v_warmup := plu_private.registration_warmup_access(v_registration.id, clock_timestamp());
    if not coalesce((v_warmup ->> 'allowed')::boolean, false) then
      raise exception 'Hoy no compite ni entrena a nadie que compita hoy.'
        using errcode = 'PLU16';
    end if;
    v_window := plu_private.warmup_access_window_key(clock_timestamp());
  else
    v_window := plu_private.competitor_access_window_key(clock_timestamp());
  end if;

  begin
    insert into public.check_ins(
      event_id, attendee_kind, registration_id, gate, scanned_by_label, access_window_key
    ) values (
      v_registration.event_id, 'athlete', v_registration.id,
      nullif(trim(p_gate), ''), left(p_actor, 200), v_window
    ) returning * into v_checkin;
  exception when unique_violation then
    if v_is_warmup then
      raise exception 'Ya ingreso hoy a la entrada en calor.' using errcode = 'PLU06';
    end if;
    raise exception 'Este competidor ya ingreso hoy.' using errcode = 'PLU06';
  end;

  insert into public.domain_audit_logs(
    action, entity_type, entity_id, actor_type, actor_id, metadata
  ) values (
    'registration.checked_in', 'event_registration', v_registration.id::text,
    'staff', p_actor,
    jsonb_build_object(
      'eventSlug', v_event.slug,
      'gate', nullif(trim(p_gate), ''),
      'zoneScope', p_zone_scope,
      'accessWindowKey', v_window,
      'warmupReason', v_warmup ->> 'reason',
      'schedule', plu_private.registration_schedule(v_registration)
    )
  );

  return jsonb_build_object(
    'registration', to_jsonb(v_registration),
    'checkIn', to_jsonb(v_checkin),
    'schedule', plu_private.registration_schedule(v_registration),
    'warmup', v_warmup
  );
end $$;

revoke all on function public.staff_check_in_registration(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.staff_check_in_registration(uuid, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 3. Verificación
-- ---------------------------------------------------------------------------

do $verification$
begin
  if position('competitor_door_window' in pg_get_functiondef(
    'public.staff_check_in_registration(uuid,text,text,text)'::regprocedure
  )) = 0 then
    raise exception 'staff_check_in_registration no mira la ventana del competidor.';
  end if;
  if position('argentina_today' in pg_get_functiondef(
    'public.staff_check_in_registration(uuid,text,text,text)'::regprocedure
  )) = 0 then
    raise exception 'staff_check_in_registration perdió la fecha argentina de la afiliación.';
  end if;
  if has_function_privilege('anon', 'public.staff_registration_door_window(uuid)', 'execute') then
    raise exception 'staff_registration_door_window no puede ser público.';
  end if;
end;
$verification$;
