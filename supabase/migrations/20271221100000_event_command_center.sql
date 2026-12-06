-- Command Center del operativo: una foto en vivo del ingreso de un evento.
--
-- Una sola RPC de lectura para que el tablero no compita con la puerta por los
-- slots del pooler: el panel la pide cada 15 s y cada pedido es UNA consulta.
--
-- Separa a propósito tres cosas que el informe de escaneos mezcla:
--   * personas acreditadas (check_ins confirmados por el servidor; un juego de
--     varias credenciales cuenta como UNA persona),
--   * intentos de escaneo (checkin_scan_events: duplicados, inválidos, etc.),
--   * puestos (último escaneo visto por dispositivo o cuenta).
-- Un intento nunca suma como persona ingresada.
--
-- "Hoy" es la jornada en hora argentina, igual que las ventanas de la puerta.
-- No expone token del QR, DNI ni nombre: solo conteos, puertas y rótulos de
-- puesto que el staff ya ve en el informe de escaneos.

create or replace function public.staff_get_event_command_center(
  p_event_slug text,
  p_rate_minutes integer default 30
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_event public.events;
  v_now timestamptz := now();
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_rate_minutes integer;
  v_rate_from timestamptz;
  v_people jsonb;
  v_attempts jsonb;
  v_rate jsonb;
  v_by_gate jsonb;
  v_stations jsonb;
  v_last_check_in timestamptz;
begin
  select * into v_event from public.events where slug = p_event_slug;
  if not found then
    raise exception 'Evento no encontrado.' using errcode = 'PLU02';
  end if;

  v_rate_minutes := least(greatest(coalesce(p_rate_minutes, 30), 5), 180);
  v_day_start := (v_now at time zone 'America/Argentina/Buenos_Aires')::date::timestamp
    at time zone 'America/Argentina/Buenos_Aires';
  v_day_end := v_day_start + interval '1 day';
  v_rate_from := date_trunc('minute', v_now) - make_interval(mins => v_rate_minutes - 1);

  with
    sold as (
      select
        count(*) filter (where t.status = 'pagada') as issued,
        count(*) filter (where t.status = 'pendiente_pago') as pending,
        count(*) filter (where t.status = 'cancelada') as cancelled
      from public.tickets t
      where t.event_id = v_event.id and t.is_primary_credential
    ),
    competitors as (
      select
        count(*) filter (where r.status in ('pagada', 'confirmada')) as confirmed,
        count(*) filter (where r.status in ('pendiente_pago', 'observada', 'borrador')) as pending
      from public.event_registrations r
      where r.event_id = v_event.id
    ),
    spectators_in as (
      select
        count(distinct coalesce(t.bundle_id, t.id)) as total,
        count(distinct coalesce(t.bundle_id, t.id))
          filter (where ci.scanned_at >= v_day_start and ci.scanned_at < v_day_end) as today
      from public.check_ins ci
      join public.tickets t on t.id = ci.ticket_id
      where ci.event_id = v_event.id and ci.ticket_id is not null
    ),
    competitors_in as (
      select
        count(distinct ci.registration_id) as total,
        count(distinct ci.registration_id)
          filter (where ci.scanned_at >= v_day_start and ci.scanned_at < v_day_end) as today
      from public.check_ins ci
      where ci.event_id = v_event.id and ci.registration_id is not null
    )
  select jsonb_build_object(
    'ticketsIssued', sold.issued,
    'ticketsPending', sold.pending,
    'ticketsCancelled', sold.cancelled,
    'competitorsConfirmed', competitors.confirmed,
    'competitorsPending', competitors.pending,
    'spectatorsInToday', spectators_in.today,
    'spectatorsInTotal', spectators_in.total,
    'competitorsInToday', competitors_in.today,
    'competitorsInTotal', competitors_in.total
  )
  into v_people
  from sold, competitors, spectators_in, competitors_in;

  select max(ci.scanned_at) into v_last_check_in
  from public.check_ins ci
  where ci.event_id = v_event.id;

  -- Ingresos confirmados por minuto, con los minutos vacíos en cero para que
  -- el gráfico no "salte" un hueco.
  select coalesce(jsonb_agg(jsonb_build_object('minute', m.minute, 'count', coalesce(c.total, 0))
    order by m.minute), '[]'::jsonb)
  into v_rate
  from generate_series(v_rate_from, date_trunc('minute', v_now), interval '1 minute') as m(minute)
  left join (
    select date_trunc('minute', ci.scanned_at) as minute, count(*) as total
    from public.check_ins ci
    where ci.event_id = v_event.id and ci.scanned_at >= v_rate_from
    group by 1
  ) c on c.minute = m.minute;

  select coalesce(jsonb_agg(jsonb_build_object('gate', g.gate, 'count', g.total)
    order by g.total desc), '[]'::jsonb)
  into v_by_gate
  from (
    select coalesce(nullif(trim(ci.gate), ''), '—') as gate, count(*) as total
    from public.check_ins ci
    where ci.event_id = v_event.id
      and ci.scanned_at >= v_day_start and ci.scanned_at < v_day_end
    group by 1
  ) g;

  -- Intentos del día. `offline` son los ingresos que entraron por la cola de
  -- un puesto sin señal; `rejectedOffline`, los que la cola subió y el
  -- servidor rechazó al sincronizar (conflictos a revisar). Las filas de una
  -- planilla de papel (`device_id` `paper:<listado>`) van aparte: un error de
  -- tipeo al digitalizar no es un conflicto de la puerta.
  select jsonb_build_object(
    'total', count(*),
    'admitted', count(*) filter (where e.outcome in ('checked_in', 'ready')),
    'alreadyUsed', count(*) filter (where e.outcome = 'already_used'),
    'invalid', count(*) filter (where e.outcome in ('invalid', 'not_found')),
    'notEligible', count(*) filter (
      where e.outcome in ('not_ready', 'wrong_zone', 'not_yet_valid', 'expired', 'no_registration')
    ),
    'offline', count(*) filter (
      where e.offline and not p.paper and e.outcome in ('checked_in', 'ready')
    ),
    'rejectedOffline', count(*) filter (
      where e.offline and not p.paper and e.outcome not in ('checked_in', 'ready')
    ),
    'paperAdmitted', count(*) filter (where p.paper and e.outcome in ('checked_in', 'ready')),
    'paperRejected', count(*) filter (where p.paper and e.outcome not in ('checked_in', 'ready'))
  )
  into v_attempts
  from public.checkin_scan_events e
  cross join lateral (select coalesce(e.device_id, '') like 'paper:%' as paper) p
  where e.event_id = v_event.id
    and e.scanned_at >= v_day_start and e.scanned_at < v_day_end;

  -- Puestos: el teléfono del panel informa su `device_id`; el puesto de
  -- Seguridad escanea por el servidor y se reconoce por la cuenta. Una
  -- planilla de papel no es un puesto: quedaría "sin escaneos" para siempre.
  select coalesce(jsonb_agg(s.row order by s.last_at desc), '[]'::jsonb)
  into v_stations
  from (
    select
      max(e.scanned_at) as last_at,
      jsonb_build_object(
        'station', coalesce(e.device_id, e.actor_label, '—'),
        'label', (array_agg(coalesce(e.actor_label, e.device_id) order by e.scanned_at desc))[1],
        'gate', (array_agg(e.gate order by e.scanned_at desc) filter (where e.gate is not null))[1],
        'lastScanAt', max(e.scanned_at),
        'lastRecordedAt', max(e.recorded_at),
        'scansToday', count(*),
        'scansLast15', count(*) filter (where e.scanned_at >= v_now - interval '15 minutes'),
        'admittedToday', count(*) filter (where e.outcome in ('checked_in', 'ready')),
        'offlineToday', count(*) filter (where e.offline)
      ) as row
    from public.checkin_scan_events e
    where e.event_id = v_event.id
      and e.scanned_at >= v_day_start and e.scanned_at < v_day_end
      and coalesce(e.device_id, '') not like 'paper:%'
    group by coalesce(e.device_id, e.actor_label, '—')
    order by max(e.scanned_at) desc
    limit 60
  ) s;

  return jsonb_build_object(
    'event', jsonb_build_object('slug', v_event.slug, 'title', v_event.title),
    'serverNow', v_now,
    'day', jsonb_build_object('from', v_day_start, 'until', v_day_end),
    'people', v_people,
    'lastCheckInAt', v_last_check_in,
    'rate', jsonb_build_object('minutes', v_rate_minutes, 'series', v_rate),
    'byGate', v_by_gate,
    'attempts', v_attempts,
    'stations', v_stations
  );
end;
$$;

revoke all on function public.staff_get_event_command_center(text, integer)
  from public, anon, authenticated;
grant execute on function public.staff_get_event_command_center(text, integer)
  to service_role;

-- Hora de una fila de planilla. `staff_check_in_ticket` y
-- `staff_check_in_registration` graban `scanned_at = now()`, o sea la hora en
-- que se digitalizó, no la que anotó el operador. Esta función corrige SOLO
-- eso, sin tocar las RPC de ingreso: la fila tiene que venir de una planilla
-- (`gate` "Planilla …"), haberse creado hace menos de 5 minutos, y la hora
-- nueva tiene que ser anterior y de la misma jornada argentina (la ventana de
-- acceso `access_window_key` no cambia). Si no se cumple, no hace nada.
create or replace function public.staff_set_paper_check_in_time(
  p_check_in_id uuid,
  p_marked_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated integer;
begin
  update public.check_ins c
     set scanned_at = p_marked_at
   where c.id = p_check_in_id
     and c.gate like 'Planilla %'
     and c.scanned_at > now() - interval '5 minutes'
     and p_marked_at <= c.scanned_at
     and (p_marked_at at time zone 'America/Argentina/Buenos_Aires')::date
       = (c.scanned_at at time zone 'America/Argentina/Buenos_Aires')::date;
  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;

revoke all on function public.staff_set_paper_check_in_time(uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.staff_set_paper_check_in_time(uuid, timestamptz)
  to service_role;

do $verification$
declare
  v_def text := pg_get_functiondef('public.staff_get_event_command_center(text,integer)'::regprocedure);
begin
  if position('qr_token' in v_def) <> 0 or position('attendee_dni' in v_def) <> 0 then
    raise exception 'El Command Center no debe exponer token del QR ni DNI.';
  end if;
  if has_function_privilege('anon', 'public.staff_get_event_command_center(text,integer)', 'execute') then
    raise exception 'anon no debe poder leer el Command Center.';
  end if;
  if has_function_privilege('anon', 'public.staff_set_paper_check_in_time(uuid,timestamptz)', 'execute')
     or has_function_privilege('authenticated', 'public.staff_set_paper_check_in_time(uuid,timestamptz)', 'execute') then
    raise exception 'Sólo el servidor puede corregir la hora de una planilla.';
  end if;
end
$verification$;
