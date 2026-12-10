-- Tablero y su informe: cada ingreso cuenta una vez, y el "No pasa" se ve.
--
-- Auditoría del 10/12 (y supabase/tests/command_center_panel_double_count.sql
-- de qa/casos-borde, que documentaba el error):
--   * La mesa del panel deja dos filas por ingreso: su vista previa ('ready',
--     evidencia del operador, con device_id) y el ingreso del servidor
--     ('checked_in', sin device_id). El tablero y el informe sumaban las dos
--     como admitidas, y el tablero las ponía en dos puestos. Ahora admitido es
--     sólo 'checked_in' (todo ingreso real lo deja: en vivo, cola sin señal y
--     planilla), 'ready' queda aparte como `previewed`, y los puestos se
--     agrupan por cuenta.
--   * El informe marcaba como "QR repetido" cada ingreso por la mesa (vista
--     previa + ingreso = dos intentos con uno que no es 'checked_in').
--   * "Sin señal" y sus conflictos cuentan sólo lo que subió una cola al
--     servidor (evidence 'server'), no el veredicto local de la mesa.
--   * 'denied_by_staff' sólo sumaba al total: ahora es `deniedByStaff`.
-- Lectura pura: no cambia ningún ingreso ni fila del rastro.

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

  -- Intentos del día. Admitido es sólo 'checked_in' (lo graba el servidor en
  -- todo ingreso real: en vivo, cola sin señal y planilla). 'ready' es la
  -- vista previa de la mesa, que después confirma con su 'checked_in': sumarla
  -- contaba dos veces cada ingreso por el panel (20280121100000).
  -- `offline` son los ingresos que entraron por la cola de un puesto sin
  -- señal; `rejectedOffline`, los que la cola subió y el servidor rechazó al
  -- sincronizar (conflictos a revisar). Los dos con evidencia del servidor:
  -- el veredicto local de la mesa sin señal no es un sync. Las filas de una
  -- planilla de papel (`device_id` `paper:<listado>`) van aparte: un error de
  -- tipeo al digitalizar no es un conflicto de la puerta. `deniedByStaff` es
  -- el "No pasa" de Seguridad (y su forma vieja: 'invalid' con ese código).
  select jsonb_build_object(
    'total', count(*),
    'admitted', count(*) filter (where e.outcome = 'checked_in'),
    'previewed', count(*) filter (where e.outcome = 'ready'),
    'alreadyUsed', count(*) filter (where e.outcome = 'already_used'),
    'invalid', count(*) filter (where e.outcome in ('invalid', 'not_found') and not p.denied),
    'notEligible', count(*) filter (
      where e.outcome in ('not_ready', 'wrong_zone', 'not_yet_valid', 'expired', 'no_registration')
    ),
    'deniedByStaff', count(*) filter (where p.denied),
    'offline', count(*) filter (
      where e.offline and e.evidence = 'server' and not p.paper and e.outcome = 'checked_in'
    ),
    'rejectedOffline', count(*) filter (
      where e.offline and e.evidence = 'server' and not p.paper and e.outcome <> 'checked_in'
    ),
    'paperAdmitted', count(*) filter (where p.paper and e.outcome = 'checked_in'),
    'paperRejected', count(*) filter (where p.paper and e.outcome not in ('checked_in', 'ready'))
  )
  into v_attempts
  from public.checkin_scan_events e
  cross join lateral (
    select
      coalesce(e.device_id, '') like 'paper:%' as paper,
      e.outcome = 'denied_by_staff' or (e.outcome = 'invalid' and coalesce(e.error_code, '') = 'denied_by_staff') as denied
  ) p
  where e.event_id = v_event.id
    and e.scanned_at >= v_day_start and e.scanned_at < v_day_end;

  -- Puestos, por cuenta: la vista previa del panel trae `device_id` y su
  -- ingreso del servidor no, y el puesto de Seguridad deja filas en vivo (sin
  -- dispositivo) y de su cola (`station:<id>`). Agrupar por dispositivo partía
  -- un mismo teléfono en dos puestos (20280121100000). Sin cuenta, el
  -- dispositivo. Una planilla de papel no es un puesto: quedaría "sin
  -- escaneos" para siempre.
  select coalesce(jsonb_agg(s.row order by s.last_at desc), '[]'::jsonb)
  into v_stations
  from (
    select
      max(e.scanned_at) as last_at,
      jsonb_build_object(
        'station', coalesce(e.actor_label, e.device_id, '—'),
        'label', (array_agg(coalesce(e.actor_label, e.device_id) order by e.scanned_at desc))[1],
        'gate', (array_agg(e.gate order by e.scanned_at desc) filter (where e.gate is not null))[1],
        'lastScanAt', max(e.scanned_at),
        'lastRecordedAt', max(e.recorded_at),
        'scansToday', count(*),
        'scansLast15', count(*) filter (where e.scanned_at >= v_now - interval '15 minutes'),
        'admittedToday', count(*) filter (where e.outcome = 'checked_in'),
        'offlineToday', count(*) filter (where e.offline)
      ) as row
    from public.checkin_scan_events e
    where e.event_id = v_event.id
      and e.scanned_at >= v_day_start and e.scanned_at < v_day_end
      and coalesce(e.device_id, '') not like 'paper:%'
    group by coalesce(e.actor_label, e.device_id, '—')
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

create or replace function public.staff_get_event_scan_error_report(
  p_event_slug text,
  p_from timestamptz default null,
  p_until timestamptz default null,
  p_limit integer default 100
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event public.events;
  v_from timestamptz;
  v_until timestamptz;
  v_limit integer;
  v_summary jsonb;
  v_by_outcome jsonb;
  v_by_gate jsonb;
  v_by_hour jsonb;
  v_repeated jsonb;
  v_recent jsonb;
begin
  select * into v_event from public.events where slug = p_event_slug;
  if not found then
    raise exception 'Evento no encontrado.' using errcode = 'PLU02';
  end if;

  v_limit := least(greatest(coalesce(p_limit, 100), 1), 200);

  if p_from is not null and p_until is not null then
    v_from := p_from;
    v_until := p_until;
  else
    select
      coalesce(min(d.date)::timestamp at time zone 'America/Argentina/Buenos_Aires', v_event.starts_at),
      coalesce((max(d.date) + 1)::timestamp at time zone 'America/Argentina/Buenos_Aires', v_event.ends_at)
    into v_from, v_until
    from public.event_days d
    where d.event_id = v_event.id;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('outcome', outcome, 'count', total)), '[]'::jsonb)
  into v_by_outcome
  from (
    select outcome, count(*) as total
    from public.checkin_scan_events
    where event_id = v_event.id and scanned_at >= v_from and scanned_at < v_until
    group by outcome
    order by total desc
  ) t;

  select jsonb_build_object(
    'total', coalesce(sum(total), 0),
    'admitted', coalesce(sum(total) filter (where outcome = 'checked_in'), 0),
    'previewed', coalesce(sum(total) filter (where outcome = 'ready'), 0),
    'rejected', coalesce(sum(total) filter (where outcome not in ('checked_in', 'ready')), 0),
    'byOutcome', v_by_outcome
  )
  into v_summary
  from (
    select outcome, count(*) as total
    from public.checkin_scan_events
    where event_id = v_event.id and scanned_at >= v_from and scanned_at < v_until
    group by outcome
  ) t;

  select coalesce(jsonb_agg(jsonb_build_object('gate', coalesce(gate, '—'), 'count', total)), '[]'::jsonb)
  into v_by_gate
  from (
    select gate, count(*) as total
    from public.checkin_scan_events
    where event_id = v_event.id and scanned_at >= v_from and scanned_at < v_until
    group by gate
    order by total desc
  ) t;

  select coalesce(jsonb_agg(jsonb_build_object('hour', hour, 'count', total) order by hour), '[]'::jsonb)
  into v_by_hour
  from (
    select date_trunc('hour', scanned_at) as hour, count(*) as total
    from public.checkin_scan_events
    where event_id = v_event.id and scanned_at >= v_from and scanned_at < v_until
    group by hour
  ) t;

  select coalesce(jsonb_agg(row), '[]'::jsonb) into v_repeated
  from (
    select jsonb_build_object(
      'qrFingerprint', s.qr_fingerprint,
      'attempts', s.attempts,
      'gates', s.gates,
      'outcomes', s.outcomes,
      'firstAt', s.first_at,
      'lastAt', s.last_at,
      'ticketCode', t.ticket_code,
      'credentialLabel', t.credential_label
    ) as row
    from (
      select
        qr_fingerprint,
        count(*) as attempts,
        array_agg(distinct gate) filter (where gate is not null) as gates,
        array_agg(distinct outcome) as outcomes,
        min(scanned_at) as first_at,
        max(scanned_at) as last_at,
        (array_agg(ticket_id order by scanned_at desc))[1] as last_ticket_id
      from public.checkin_scan_events
      where event_id = v_event.id
        and scanned_at >= v_from and scanned_at < v_until
        and qr_fingerprint is not null
        and outcome <> 'ready'
      group by qr_fingerprint
      having count(*) >= 2 and bool_or(outcome <> 'checked_in')
      order by count(*) desc
      limit 20
    ) s
    left join public.tickets t on t.id = s.last_ticket_id
  ) rows;

  select coalesce(jsonb_agg(row), '[]'::jsonb) into v_recent
  from (
    select jsonb_build_object(
      'id', e.id,
      'scannedAt', e.scanned_at,
      'outcome', e.outcome,
      'kind', e.kind,
      'evidence', e.evidence,
      'gate', e.gate,
      'zoneScope', e.zone_scope,
      'actorLabel', e.actor_label,
      'deviceId', e.device_id,
      'offline', e.offline,
      'errorCode', e.error_code,
      'ticketId', e.ticket_id,
      'ticketCode', t.ticket_code,
      'credentialLabel', t.credential_label,
      'ticketTypeName', tt.name
    ) as row
    from public.checkin_scan_events e
    left join public.tickets t on t.id = e.ticket_id
    left join public.ticket_types tt on tt.id = t.ticket_type_id
    where e.event_id = v_event.id and e.scanned_at >= v_from and e.scanned_at < v_until
    order by e.scanned_at desc
    limit v_limit
  ) rows;

  return jsonb_build_object(
    'event', jsonb_build_object(
      'slug', v_event.slug, 'title', v_event.title, 'from', v_from, 'until', v_until
    ),
    'summary', v_summary,
    'byGate', v_by_gate,
    'byHour', v_by_hour,
    'repeated', v_repeated,
    'recent', v_recent
  );
end;
$$;

revoke all on function public.staff_get_event_command_center(text, integer)
  from public, anon, authenticated;
grant execute on function public.staff_get_event_command_center(text, integer)
  to service_role;

revoke all on function public.staff_get_event_scan_error_report(text, timestamptz, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.staff_get_event_scan_error_report(text, timestamptz, timestamptz, integer)
  to service_role;

do $verification$
declare
  v_center text := pg_get_functiondef('public.staff_get_event_command_center(text,integer)'::regprocedure);
  v_report text := pg_get_functiondef(
    'public.staff_get_event_scan_error_report(text,timestamptz,timestamptz,integer)'::regprocedure
  );
begin
  if position('deniedByStaff' in v_center) = 0 or position('''previewed''' in v_center) = 0 then
    raise exception 'El tablero no separa la vista previa ni el "No pasa".';
  end if;
  if position('''previewed''' in v_report) = 0 then
    raise exception 'El informe de escaneos sigue contando la vista previa como ingreso.';
  end if;
  if position('qr_token' in v_center) <> 0 or position('attendee_dni' in v_center) <> 0
     or position('qr_token' in v_report) <> 0 or position('attendee_dni' in v_report) <> 0 then
    raise exception 'El tablero y el informe no deben exponer token del QR ni DNI.';
  end if;
  if has_function_privilege('anon', 'public.staff_get_event_command_center(text,integer)', 'execute')
     or has_function_privilege('anon',
       'public.staff_get_event_scan_error_report(text,timestamptz,timestamptz,integer)', 'execute') then
    raise exception 'anon no debe poder leer el tablero ni el informe.';
  end if;
end
$verification$;
