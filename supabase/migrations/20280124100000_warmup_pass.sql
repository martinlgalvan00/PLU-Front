-- Entrada en calor habilitada por persona (decisión del usuario, 11/12/2026).
--
-- La credencial de un competidor abre la entrada en calor el día en que
-- compite o los días en que compite alguien a quien entrena (vínculo del
-- pesaje). La organización necesita además poder habilitar a una persona
-- puntual todos los días del torneo, entrene o no a alguien que compite ese
-- día (el caso que lo motivó: el organizador, que compite el 13 y trabaja en
-- el calor el 12). Es una excepción explícita, por evento y por persona, que
-- la carga el staff (por ahora por script/SQL, sin pantalla).
--
-- 1. public.event_warmup_passes: la excepción (evento + atleta).
-- 2. plu_private.registration_warmup_access: razón nueva 'pass' (después de
--    'competes' y 'coach', antes de 'no_schedule'/'not_today'), sólo en un
--    día del torneo. 'allowed' sigue siendo reason <> 'not_today', así que
--    staff_check_in_registration no cambia.
-- 3. staff_get_event_checkin_allowlist: re-emitida desde 20280107100000. El
--    bloque `warmup` suma `pass` y, con la excepción, todos los días del
--    torneo en `coachingDays`: el puesto sin señal de una versión anterior
--    (que no conoce `pass`) igual la deja pasar como entrenador.
-- 4. staff_get_event_checkin_allowlist_revision: re-emitida sumando las
--    excepciones, para que cargar una baje la lista de nuevo a los teléfonos.
-- Re-ejecutable.

create table if not exists public.event_warmup_passes (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  organization_id uuid,
  athlete_id uuid not null references public.athletes(id) on delete cascade,
  note text check (note is null or char_length(note) <= 200),
  created_by text,
  created_at timestamptz not null default now(),
  constraint event_warmup_passes_pair unique (event_id, athlete_id)
);

-- Sólo el servidor (service_role) lee y escribe. Sin policies: nadie más.
alter table public.event_warmup_passes enable row level security;
revoke all on public.event_warmup_passes from anon, authenticated;

comment on table public.event_warmup_passes is
  'Excepción de la organización: la credencial de competidor de esta persona abre la entrada en calor todos los días del torneo, entrene o no a alguien que compite ese día.';

create or replace function plu_private.registration_warmup_access(
  p_registration_id uuid,
  p_at timestamptz default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_at timestamptz := coalesce(p_at, now());
  v_today date := (v_at at time zone 'America/Argentina/Buenos_Aires')::date;
  v_registration public.event_registrations;
  v_own_day date;
  v_coaching jsonb;
  v_coaching_today boolean;
  v_pass boolean;
  v_checkin public.check_ins;
  v_reason text;
begin
  select * into v_registration from public.event_registrations where id = p_registration_id;
  if not found then
    return null;
  end if;

  select d.date into v_own_day from public.event_days d where d.id = v_registration.event_day_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'registration_id', r.id,
           'name', a.full_name,
           'day', d.date,
           'day_label', d.label,
           'today', d.date = v_today
         ) order by d.date nulls last, a.full_name), '[]'::jsonb),
         coalesce(bool_or(d.date = v_today), false)
  into v_coaching, v_coaching_today
  from public.event_registration_coaches l
  join public.event_registrations r on r.id = l.registration_id
  join public.athletes a on a.id = r.athlete_id
  left join public.event_days d on d.id = r.event_day_id
  where l.event_id = v_registration.event_id
    and l.coach_athlete_id = v_registration.athlete_id
    and r.status = 'confirmada';

  -- La excepción vale sólo en un día del torneo: fuera de la grilla no abre.
  v_pass := exists (
    select 1
    from public.event_warmup_passes p
    join public.event_days d on d.event_id = p.event_id and d.date = v_today
    where p.event_id = v_registration.event_id
      and p.athlete_id = v_registration.athlete_id
  );

  v_reason := case
    when v_own_day = v_today then 'competes'
    when v_coaching_today then 'coach'
    when v_pass then 'pass'
    when v_own_day is null then 'no_schedule'
    else 'not_today'
  end;

  select * into v_checkin
  from public.check_ins
  where registration_id = p_registration_id
    and access_window_key = plu_private.warmup_access_window_key(v_at)
  order by scanned_at desc
  limit 1;

  return jsonb_build_object(
    'allowed', v_reason <> 'not_today',
    'reason', v_reason,
    'competes_day', v_own_day,
    'coaching', v_coaching,
    'pass', v_pass,
    'check_in', case when v_checkin.id is null then null else jsonb_build_object(
      'id', v_checkin.id, 'gate', v_checkin.gate, 'scanned_at', v_checkin.scanned_at
    ) end
  );
end $$;
revoke all on function plu_private.registration_warmup_access(uuid, timestamptz) from public, anon, authenticated;

create or replace function public.staff_get_event_checkin_allowlist(p_event_slug text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event public.events;
  v_tickets jsonb;
  v_registrations jsonb;
begin
  select * into v_event from public.events where slug = p_event_slug;
  if not found then raise exception 'Evento no encontrado.' using errcode = 'PLU02'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'ticketId', t.id, 'credentialGeneration', t.credential_generation,
    'qrToken', t.qr_token, 'ticketCode', t.ticket_code, 'gateCode', t.gate_code,
    'attendeeName', t.attendee_name, 'attendeeDni', t.attendee_dni,
    'ticketTypeId', t.ticket_type_id, 'ticketTypeName', tt.name,
    'ticketTypeDescription', tt.description,
    'validityMode', tt.qr_validity_mode,
    'credentialLabel', coalesce(t.credential_label, 'Entrada general'),
    'credentialScopes', coalesce(t.credential_scopes, array['gate_tickets']),
    'validFrom', w.valid_from, 'validUntil', w.valid_until,
    'validityStatus', w.validity_status, 'accessWindowKey', w.access_window_key,
    'status', t.status, 'checkedInAt', c.scanned_at
  )), '[]'::jsonb) into v_tickets
  from public.tickets t
  join public.ticket_types tt on tt.id = t.ticket_type_id
  cross join lateral plu_private.resolve_ticket_type_access_window(t.id, clock_timestamp()) w
  left join public.check_ins c on c.ticket_id = t.id and c.access_window_key = w.access_window_key
  where t.event_id = v_event.id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'credentialToken', a.credential_token,
    'qrToken', m.qr_token, 'memberCode', m.member_code,
    'registrationId', r.id, 'athleteName', a.full_name,
    'athleteDocument', a.document_id, 'division', r.division, 'category', r.category,
    'status', r.status, 'checkedInAt', c.scanned_at,
    'accessWindowKey', c.access_window_key,
    -- Entrada en calor sin señal: los mismos datos con que decide
    -- registration_warmup_access, para que el puesto lo resuelva con la lista.
    -- Con la excepción (event_warmup_passes) suma todos los días del torneo
    -- a coachingDays: un puesto anterior a `pass` la deja pasar igual.
    'warmup', jsonb_build_object(
      'competesDay', own_day.date,
      'coachingDays', case when pass.days is null then coaching.days else (
        select coalesce(jsonb_agg(distinct x order by x), '[]'::jsonb)
        from jsonb_array_elements(coaching.days || pass.days) x
      ) end,
      'pass', pass.days is not null,
      'checkedInAt', wc.scanned_at
    )
  )), '[]'::jsonb) into v_registrations
  from public.event_registrations r
  join public.athletes a on a.id = r.athlete_id
  left join lateral (
    select mm.qr_token, mm.member_code
    from public.memberships mm
    where mm.athlete_id = a.id
      and mm.status = 'activa'
      and coalesce(mm.start_date, plu_private.argentina_today()) <= plu_private.argentina_today()
      and coalesce(mm.expiration_date, plu_private.argentina_today() - 1) >= plu_private.argentina_today()
    order by mm.expiration_date desc nulls last
    limit 1
  ) m on true
  left join lateral (
    select c.scanned_at, c.access_window_key
    from public.check_ins c
    where c.registration_id = r.id
      and c.access_window_key = plu_private.competitor_access_window_key(clock_timestamp())
    order by c.scanned_at desc
    limit 1
  ) c on true
  left join public.event_days own_day on own_day.id = r.event_day_id
  left join lateral (
    select coalesce(jsonb_agg(distinct d.date) filter (where d.date is not null), '[]'::jsonb) as days
    from public.event_registration_coaches l
    join public.event_registrations coached on coached.id = l.registration_id
    left join public.event_days d on d.id = coached.event_day_id
    where l.event_id = r.event_id
      and l.coach_athlete_id = r.athlete_id
      and coached.status = 'confirmada'
  ) coaching on true
  left join lateral (
    select jsonb_agg(distinct d.date) as days
    from public.event_warmup_passes p
    join public.event_days d on d.event_id = p.event_id
    where p.event_id = r.event_id
      and p.athlete_id = r.athlete_id
    having count(*) > 0
  ) pass on true
  left join lateral (
    select wc.scanned_at
    from public.check_ins wc
    where wc.registration_id = r.id
      and wc.access_window_key = plu_private.warmup_access_window_key(clock_timestamp())
    order by wc.scanned_at desc
    limit 1
  ) wc on true
  where r.event_id = v_event.id
    and r.status = 'confirmada'
    and (not coalesce(v_event.requires_membership, true) or m.qr_token is not null);

  return jsonb_build_object('tickets', v_tickets, 'registrations', v_registrations);
end;
$$;

revoke all on function public.staff_get_event_checkin_allowlist(text)
  from public, anon, authenticated;
grant execute on function public.staff_get_event_checkin_allowlist(text)
  to service_role;

create or replace function public.staff_get_event_checkin_allowlist_revision(p_event_slug text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select concat_ws(
    '|',
    e.id::text,
    current_date::text,
    to_char(clock_timestamp() at time zone 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD'),
    -- El evento entero: fechas, sede, requires_membership, ventana de puerta.
    md5(e::text),
    (
      select coalesce(md5(string_agg(d::text, ',' order by d.id)), '0')
      from public.event_days d
      where d.event_id = e.id
    ),
    (
      select coalesce(md5(string_agg(s::text, ',' order by s.id)), '0')
      from public.event_sessions s
      where s.event_id = e.id
    ),
    (
      select coalesce(md5(string_agg(tt::text, ',' order by tt.id)), '0')
      from public.ticket_types tt
      where tt.event_id = e.id
    ),
    (
      select coalesce(md5(string_agg(td::text, ',' order by td.ticket_type_id, td.event_day_id)), '0')
      from public.ticket_type_days td
      join public.ticket_types tt on tt.id = td.ticket_type_id
      where tt.event_id = e.id
    ),
    (
      select coalesce(md5(string_agg(t::text, ',' order by t.id)), '0')
      from public.tickets t
      where t.event_id = e.id
    ),
    (select count(*)::text from public.check_ins c where c.event_id = e.id),
    (select coalesce(max(c.scanned_at)::text, '0') from public.check_ins c where c.event_id = e.id),
    (
      select coalesce(md5(string_agg(r::text, ',' order by r.id)), '0')
      from public.event_registrations r
      where r.event_id = e.id and r.status = 'confirmada'
    ),
    -- Vínculos entrenador → competidor: deciden la entrada en calor sin señal.
    (
      select coalesce(md5(string_agg(concat_ws(';', l.registration_id, l.coach_athlete_id), ',' order by l.id)), '0')
      from public.event_registration_coaches l
      where l.event_id = e.id
    ),
    -- Excepciones de entrada en calor (20280124100000).
    (
      select coalesce(md5(string_agg(concat_ws(';', p.id, p.athlete_id), ',' order by p.id)), '0')
      from public.event_warmup_passes p
      where p.event_id = e.id
    ),
    -- De atletas y membresías, sólo lo que la lista muestra (no la ficha entera).
    (
      select coalesce(md5(string_agg(
        concat_ws(';', a.id, a.credential_token, a.full_name, a.document_id),
        ',' order by a.id
      )), '0')
      from public.athletes a
      where a.id in (
        select r.athlete_id
        from public.event_registrations r
        where r.event_id = e.id and r.status = 'confirmada'
      )
    ),
    (
      select coalesce(md5(string_agg(
        concat_ws(';', m.id, m.status, m.qr_token, m.member_code, m.start_date, m.expiration_date),
        ',' order by m.id
      )), '0')
      from public.memberships m
      where m.athlete_id in (
        select r.athlete_id
        from public.event_registrations r
        where r.event_id = e.id and r.status = 'confirmada'
      )
    )
  )
  from public.events e
  where e.slug = p_event_slug;
$$;

revoke all on function public.staff_get_event_checkin_allowlist_revision(text)
  from public, anon, authenticated;
grant execute on function public.staff_get_event_checkin_allowlist_revision(text)
  to service_role;

do $verify$
begin
  if position('''pass''' in pg_get_functiondef('plu_private.registration_warmup_access(uuid, timestamptz)'::regprocedure)) = 0 then
    raise exception 'registration_warmup_access no conoce la excepción (pass).';
  end if;
  if position('event_warmup_passes' in pg_get_functiondef('public.staff_get_event_checkin_allowlist(text)'::regprocedure)) = 0 then
    raise exception 'La lista del puesto no lee event_warmup_passes.';
  end if;
  if position('event_warmup_passes' in pg_get_functiondef('public.staff_get_event_checkin_allowlist_revision(text)'::regprocedure)) = 0 then
    raise exception 'La revisión de la lista no cuenta event_warmup_passes.';
  end if;
end
$verify$;
