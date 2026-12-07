-- Entrada en calor sin señal (decisión del usuario, 07/12/2026).
--
-- Hasta acá el puesto de la entrada en calor no dejaba pasar a nadie sin
-- conexión (`needs_online`): la lista del teléfono no sabía qué día compite
-- cada atleta ni a quién entrena. Ahora cada inscripción de la lista trae lo
-- mismo con que decide plu_private.registration_warmup_access:
--   - warmup.competesDay: día asignado en la grilla (o null).
--   - warmup.coachingDays: días en que compiten los atletas que entrena.
--   - warmup.checkedInAt: su ingreso de hoy a la entrada en calor (la ventana
--     `warmup:event_day:…`, distinta de la puerta general).
-- El ingreso encolado se sincroniza con staff_check_in_registration, que
-- vuelve a aplicar la regla en el servidor.
--
-- 1. staff_get_event_checkin_allowlist: re-emitida desde el cuerpo vigente
--    (20280101100000) con el bloque `warmup`.
-- 2. staff_get_event_checkin_allowlist_revision: re-emitida desde
--    20271213100000 sumando los vínculos de entrenador, para que un cambio en
--    el pesaje baje la lista de nuevo a los teléfonos.
-- Re-ejecutable.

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
    'warmup', jsonb_build_object(
      'competesDay', own_day.date,
      'coachingDays', coaching.days,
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
