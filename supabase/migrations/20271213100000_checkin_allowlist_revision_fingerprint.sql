-- Sello de la lista de puerta (ETag de GET /api/tickets/allowlist/:slug).
--
-- El sello de 20271116120000 miraba conteos y max(updated_at), y eso dejaba
-- pasar cambios: varias escrituras sobre tickets e inscripciones no tocan
-- updated_at (no hay trigger que lo haga), y la ventana de acceso de cada
-- entrada y la del competidor salen de events, event_days, event_sessions y
-- ticket_type_days, que el sello no miraba. El dispositivo recibía 304 y se
-- quedaba con la lista vieja: con fechas o jornadas corregidas, o con una
-- entrada cancelada todavía admitible offline.
--
-- Ahora el sello es una huella de las columnas que la lista y la ventana de
-- puerta devuelven, sin depender de updated_at. Son tablas acotadas por
-- evento; la huella cuesta pocos milisegundos y sigue siendo mucho más barata
-- que bajar la lista entera en cada consulta.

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
