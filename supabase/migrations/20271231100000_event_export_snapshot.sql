-- Exportación de participantes de un evento (§16): una instantánea consistente.
--
-- Una sola RPC de lectura por descarga. Es `stable`: Postgres usa para TODAS
-- sus sentencias la foto tomada al empezar la consulta que la llama, así que
-- inscripciones, entradas e ingresos salen del mismo instante aunque se estén
-- escaneando QR en la puerta. `cutoff` es ese instante y va impreso en cada
-- archivo ("datos al ...").
--
-- Juegos de datos:
--   participants    una fila por persona: competidores (inscripciones) y
--                   público (entradas), con su primer ingreso.
--   records         cada ingreso confirmado (check_ins).
--   incidents       incidencias de la puerta (checkin_incidents).
--   sync_conflicts  ingresos que un puesto sin señal subió y el servidor
--                   rechazó al sincronizar (checkin_scan_events offline).
--                   Mismo criterio que `rejectedOffline` del Command Center:
--                   sin las filas de planilla de papel (`device_id` paper:%).
--   paper_rejections  filas de una planilla de papel que el servidor rechazó
--                   al digitalizarla: un error de tipeo no es un conflicto
--                   de la puerta, pero el supervisor tiene que revisarlo.
--
-- Datos personales: nombre y los ÚLTIMOS 4 dígitos del documento. Nunca el
-- documento completo, el token del QR ni el código de puerta: el padrón con
-- DNI completo para cotejar identidad sigue siendo `door-roster`.
--
-- Tope de filas (`p_limit`, máximo 50 000): si se corta, `truncated` = true y
-- la UI lo avisa. Lo llama solo el backend (service_role).

-- Rótulo de operador para un archivo que puede circular: `scanned_by_label`
-- y `actor_label` guardan `<userId>:<email>` o `Nombre · email`. Sale el
-- nombre, o la parte local del email si no hay nombre; nunca el id interno
-- ni el email completo. Se resuelve acá para que el dato crudo no salga de
-- la base.
create or replace function plu_private.export_actor_label(p_label text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(btrim(case
    when p_label ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:'
      then split_part(substr(p_label, 38), '@', 1)
    when position(' · ' in p_label) > 0 then split_part(p_label, ' · ', 1)
    when position('@' in p_label) > 0 then split_part(p_label, '@', 1)
    else p_label
  end), '')
$$;

revoke all on function plu_private.export_actor_label(text) from public;
revoke all on function plu_private.export_actor_label(text) from anon, authenticated;

create or replace function public.staff_get_event_export_snapshot(
  p_event_slug text,
  p_dataset text,
  p_limit integer default 20000
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_event public.events;
  v_limit integer := least(greatest(coalesce(p_limit, 20000), 1), 50000);
  v_rows jsonb;
  v_total integer;
begin
  if p_dataset not in ('participants', 'records', 'incidents', 'sync_conflicts', 'paper_rejections') then
    raise exception 'Juego de datos inválido.' using errcode = '22023';
  end if;

  select * into v_event from public.events where slug = p_event_slug;
  if not found then
    return null;
  end if;

  if p_dataset = 'participants' then
    -- Primer ingreso por PERSONA: un juego de varias credenciales (bundle)
    -- cuenta una vez, con el ingreso de cualquiera de ellas.
    with first_in as (
      select distinct on (z.person_key)
        z.person_key,
        z.scanned_at,
        z.gate,
        count(*) over (partition by z.person_key) as entries
      from (
        select coalesce(t.bundle_id, ci.ticket_id, ci.registration_id) as person_key, ci.scanned_at, ci.gate
        from public.check_ins ci
        left join public.tickets t on t.id = ci.ticket_id
        where ci.event_id = v_event.id
      ) z
      order by z.person_key, z.scanned_at
    ),
    -- Vigencia del QR por tipo de entrada, una vez por tipo y no por fila:
    -- la regla (días, un ingreso o uno por jornada, ventana o duración). El
    -- texto lo arma el cliente con i18n; acá van solo datos.
    type_validity as (
      select
        tt.id,
        jsonb_build_object(
          'mode', coalesce(tt.qr_validity_mode, 'event_days'),
          'usage', tt.access_usage_mode,
          'days', coalesce((
            select jsonb_agg(jsonb_build_object('date', ed.date, 'label', ed.label) order by ed.day_index)
            from public.ticket_type_days ttd
            join public.event_days ed on ed.id = ttd.event_day_id
            where ttd.ticket_type_id = tt.id
          ), '[]'::jsonb),
          'durationMinutes', tt.qr_validity_duration_minutes,
          'from', tt.valid_from,
          'until', tt.valid_until
        ) as validity
      from public.ticket_types tt
      where tt.event_id = v_event.id
    ),
    people as (
      select
        'athlete'::text as kind,
        r.id::text as id,
        'INS-' || upper(left(replace(r.id::text, '-', ''), 8)) as ref,
        coalesce(a.full_name, '') as name,
        right(regexp_replace(coalesce(a.document_id, ''), '\D', '', 'g'), 4) as doc_suffix,
        r.status,
        r.division,
        r.category,
        null::text as ticket_type,
        d.label as day,
        s.name as session,
        f.scanned_at as first_check_in_at,
        f.gate,
        coalesce(f.entries, 0) as entries,
        null::jsonb as validity
      from public.event_registrations r
      left join public.athletes a on a.id = r.athlete_id
      left join public.event_days d on d.id = r.event_day_id
      left join public.event_sessions s on s.id = r.event_session_id
      left join first_in f on f.person_key = r.id
      where r.event_id = v_event.id
      union all
      select
        'spectator',
        t.id::text,
        t.ticket_code,
        coalesce(t.attendee_name, ''),
        right(regexp_replace(coalesce(t.attendee_dni, ''), '\D', '', 'g'), 4),
        t.status,
        null,
        null,
        coalesce(nullif(t.credential_label, ''), tt.name),
        cd.label,
        null,
        f.scanned_at,
        f.gate,
        coalesce(f.entries, 0),
        -- El día elegido (pase "el día del primer ingreso") y una excepción
        -- de acceso cargada por staff pisan la regla del tipo para esta fila.
        tv.validity || jsonb_build_object(
          'chosenDate', cd.date,
          'override', case
            when t.access_override_enabled
              and t.access_override_valid_from is not null
              and t.access_override_valid_until is not null
            then jsonb_build_object(
              'from', t.access_override_valid_from,
              'until', t.access_override_valid_until
            )
          end
        )
      from public.tickets t
      left join public.ticket_types tt on tt.id = t.ticket_type_id
      left join type_validity tv on tv.id = t.ticket_type_id
      left join public.event_days cd on cd.id = t.chosen_event_day_id
      left join first_in f on f.person_key = coalesce(t.bundle_id, t.id)
      where t.event_id = v_event.id
        and (t.bundle_id is null or t.is_primary_credential)
    )
    select
      count(*)::integer,
      coalesce(
        jsonb_agg(
          jsonb_build_object(
            'kind', p.kind, 'id', p.id, 'ref', p.ref, 'name', p.name,
            'docSuffix', nullif(p.doc_suffix, ''), 'status', p.status,
            'division', p.division, 'category', p.category,
            'ticketType', p.ticket_type, 'day', p.day, 'session', p.session,
            'firstCheckInAt', p.first_check_in_at, 'gate', p.gate, 'entries', p.entries,
            'validity', p.validity
          ) order by p.name, p.ref
        ) filter (where p.rn <= v_limit),
        '[]'::jsonb
      )
    into v_total, v_rows
    from (select *, row_number() over (order by name, ref) as rn from people) p;

  elsif p_dataset = 'records' then
    select
      count(*)::integer,
      coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', x.id, 'scannedAt', x.scanned_at, 'kind', x.attendee_kind,
            'ref', x.ref, 'name', x.name, 'gate', x.gate, 'operator', x.operator,
            'paperInitials', x.paper_initials
          ) order by x.scanned_at, x.id
        ) filter (where x.rn <= v_limit),
        '[]'::jsonb
      )
    into v_total, v_rows
    from (
      select
        ci.id::text as id,
        ci.scanned_at,
        ci.attendee_kind,
        coalesce(t.ticket_code, 'INS-' || upper(left(replace(ci.registration_id::text, '-', ''), 8))) as ref,
        coalesce(t.attendee_name, a.full_name, '') as name,
        ci.gate,
        plu_private.export_actor_label(ci.scanned_by_label) as operator,
        pi.initials as paper_initials,
        row_number() over (order by ci.scanned_at, ci.id) as rn
      from public.check_ins ci
      left join public.tickets t on t.id = ci.ticket_id
      left join public.event_registrations r on r.id = ci.registration_id
      left join public.athletes a on a.id = r.athlete_id
      -- Ingreso cargado desde una planilla: las iniciales anotadas en el
      -- papel viven en el intento (`metadata.paper.operator`).
      left join lateral (
        select e.metadata -> 'paper' ->> 'operator' as initials
        from public.checkin_scan_events e
        where ci.gate like 'Planilla %'
          and e.event_id = ci.event_id
          and coalesce(e.device_id, '') like 'paper:%'
          and e.outcome in ('checked_in', 'ready')
          and (e.ticket_id = ci.ticket_id or e.registration_id = ci.registration_id)
        order by e.recorded_at desc
        limit 1
      ) pi on true
      where ci.event_id = v_event.id
    ) x;

  elsif p_dataset = 'incidents' then
    select
      count(*)::integer,
      coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', x.id, 'reportedAt', x.reported_at, 'kind', x.kind, 'status', x.status,
            'gate', x.gate, 'zone', x.zone_scope, 'ref', x.ticket_code, 'note', x.note,
            'reportedBy', x.reported_by, 'resolvedBy', x.resolved_by,
            'resolvedAt', x.resolved_at, 'resolution', x.resolution_note
          ) order by x.reported_at, x.id
        ) filter (where x.rn <= v_limit),
        '[]'::jsonb
      )
    into v_total, v_rows
    from (
      select
        i.id::text as id, i.reported_at, i.kind, i.status, i.gate, i.zone_scope,
        t.ticket_code, i.note, i.reported_by, i.resolved_by, i.resolved_at, i.resolution_note,
        row_number() over (order by i.reported_at, i.id) as rn
      from public.checkin_incidents i
      left join public.tickets t on t.id = i.ticket_id
      where i.event_id = v_event.id
    ) x;

  else
    select
      count(*)::integer,
      coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', x.id, 'scannedAt', x.scanned_at, 'recordedAt', x.recorded_at,
            'outcome', x.outcome, 'errorCode', x.error_code, 'kind', x.kind,
            'ref', x.ref, 'name', x.name, 'gate', x.gate,
            'device', x.device_id, 'operator', plu_private.export_actor_label(x.actor_label),
            'paperInitials', x.paper_initials, 'paperNote', x.paper_note
          ) order by x.scanned_at, x.id
        ) filter (where x.rn <= v_limit),
        '[]'::jsonb
      )
    into v_total, v_rows
    from (
      select
        e.id::text as id, e.scanned_at, e.recorded_at, e.outcome, e.error_code, e.kind,
        coalesce(
          t.ticket_code,
          case when e.registration_id is not null
            then 'INS-' || upper(left(replace(e.registration_id::text, '-', ''), 8)) end
        ) as ref,
        coalesce(t.attendee_name, a.full_name) as name,
        e.gate, e.device_id, e.actor_label,
        e.metadata -> 'paper' ->> 'operator' as paper_initials,
        e.metadata -> 'paper' ->> 'note' as paper_note,
        row_number() over (order by e.scanned_at, e.id) as rn
      from public.checkin_scan_events e
      left join public.tickets t on t.id = e.ticket_id
      left join public.event_registrations r on r.id = e.registration_id
      left join public.athletes a on a.id = r.athlete_id
      cross join lateral (select coalesce(e.device_id, '') like 'paper:%' as paper) p
      where e.event_id = v_event.id
        and e.outcome not in ('checked_in', 'ready')
        and case
          when p_dataset = 'paper_rejections' then p.paper
          else e.offline and not p.paper
        end
    ) x;
  end if;

  return jsonb_build_object(
    'event', jsonb_build_object(
      'id', v_event.id, 'slug', v_event.slug, 'title', v_event.title,
      'startsAt', v_event.starts_at, 'endsAt', v_event.ends_at
    ),
    'dataset', p_dataset,
    'cutoff', now(),
    'total', v_total,
    'truncated', v_total > v_limit,
    'rows', v_rows
  );
end;
$$;

revoke all on function public.staff_get_event_export_snapshot(text, text, integer) from public;
revoke all on function public.staff_get_event_export_snapshot(text, text, integer) from anon, authenticated;
grant execute on function public.staff_get_event_export_snapshot(text, text, integer)
  to service_role;

do $verification$
declare
  v_def text := pg_get_functiondef('public.staff_get_event_export_snapshot(text,text,integer)'::regprocedure);
begin
  if plu_private.export_actor_label('11111111-2222-4333-8444-555555555555:puerta1@plu.test') <> 'puerta1'
    or plu_private.export_actor_label('Ana Paz · ana@plu.test') <> 'Ana Paz' then
    raise exception 'El rótulo de operador no debe exponer id ni email.';
  end if;
  if position('qr_token' in v_def) <> 0 or position('gate_code' in v_def) <> 0 then
    raise exception 'La exportación no debe exponer el token del QR ni el código de puerta.';
  end if;
  if has_function_privilege('anon', 'public.staff_get_event_export_snapshot(text,text,integer)', 'execute')
    or has_function_privilege('authenticated', 'public.staff_get_event_export_snapshot(text,text,integer)', 'execute') then
    raise exception 'Solo el backend puede leer la exportación.';
  end if;
end
$verification$;
