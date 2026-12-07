-- Puerta y QR: privacidad y reloj argentino.
--
-- 1. Fecha de Argentina para la vigencia de la afiliación. `current_date` es la
--    fecha de la sesión (UTC en Supabase): una afiliación que vencía el día X
--    se cortaba a las 21:00 de Argentina, y una que empezaba el día X abría a
--    las 21:00 del día anterior. Las claves de ingreso ya usaban la hora
--    argentina; ahora la vigencia también.
-- 2. La consulta pública del QR (`public.get_membership_by_code_or_token`, que
--    llama cualquiera con la anon key) devolvía DNI, fecha de nacimiento y foto
--    cuando el código era el token. El token viaja en el QR, y el QR termina en
--    historias de Instagram y capturas reenviadas. La proyección pública queda
--    en nombre, afiliación e inscripciones, sin el puesto de los ingresos, y
--    sólo acepta el token: el número de socio es correlativo y permitía
--    recorrer el padrón. La puerta coteja el documento por la vía de staff
--    (`staff_get_membership_by_code_or_token`, sólo service_role), que no cambia.
-- 3. La implementación privilegiada (`plu_private`) deja de tener grant a anon
--    y authenticated: el wrapper público pasa a security definer.
-- 4. Rotar la credencial también rota el `memberships.qr_token` legado: antes la
--    RPC seguía resolviendo el QR viejo por esa columna y la rotación no cerraba
--    nada. Acepta el tipo de actor para que el atleta pueda regenerar su QR.
-- 5. El código de puerta de las entradas (XXX-XXX) sale de bytes criptográficos
--    en vez de `random()`.

-- ---------------------------------------------------------------------------
-- 1. Hoy en Argentina
-- ---------------------------------------------------------------------------
-- `now()` y no `clock_timestamp()`: así la función es STABLE y una misma
-- transacción ve un solo "hoy".
create or replace function plu_private.argentina_today()
returns date
language sql
stable
set search_path = pg_catalog
as $$
  select (now() at time zone 'America/Argentina/Buenos_Aires')::date;
$$;

revoke all on function plu_private.argentina_today() from public, anon, authenticated;
grant execute on function plu_private.argentina_today() to service_role;

-- ---------------------------------------------------------------------------
-- 2. Ingreso del competidor (cuerpo vigente de 20271204100000, con la fecha
--    argentina para la afiliación)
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
-- 3. Lista offline (cuerpo vigente de 20271116120000, con la fecha argentina).
--    Express reemplaza tokens y documentos por huellas antes de mandarla al
--    teléfono (shared/doorPrivacy.js); la RPC sigue siendo sólo service_role.
-- ---------------------------------------------------------------------------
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
    'accessWindowKey', c.access_window_key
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

-- ---------------------------------------------------------------------------
-- 4. Credencial: implementación privilegiada (cuerpo vigente de
--    20271116120000, con la fecha argentina). La usan la puerta (vía staff) y
--    el wrapper público, que recorta lo que no puede salir.
-- ---------------------------------------------------------------------------
create or replace function plu_private.get_membership_by_code_or_token(
  p_code text,
  p_event_slug text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token uuid;
  v_athlete public.athletes;
  v_membership public.memberships;
  v_registration public.event_registrations;
  v_event public.events;
  v_checkin public.check_ins;
  v_registrations jsonb;
  v_schedule jsonb;
  v_athlete_json jsonb;
  v_by_token boolean := false;
begin
  begin
    v_token := p_code::uuid;
  exception
    when invalid_text_representation then
      v_token := null;
  end;

  if v_token is not null then
    select * into v_athlete from public.athletes where credential_token = v_token;

    if not found then
      select a.* into v_athlete
      from public.memberships m
      join public.athletes a on a.id = m.athlete_id
      where m.qr_token = v_token;
    end if;

    v_by_token := v_athlete.id is not null;
  else
    select a.* into v_athlete
    from public.memberships m
    join public.athletes a on a.id = m.athlete_id
    where m.member_code = p_code;
  end if;

  if v_athlete.id is null then
    raise exception 'Credencial no encontrada.' using errcode = 'PLU02';
  end if;

  select * into v_membership
  from public.memberships m
  where m.athlete_id = v_athlete.id
    and m.status = 'activa'
    and coalesce(m.start_date, plu_private.argentina_today()) <= plu_private.argentina_today()
    and coalesce(m.expiration_date, plu_private.argentina_today() - 1) >= plu_private.argentina_today()
  order by m.expiration_date desc
  limit 1;

  if v_membership.id is null then
    select * into v_membership
    from public.memberships m
    where m.athlete_id = v_athlete.id
    order by m.expiration_date desc nulls last, m.created_at desc
    limit 1;
  end if;

  if p_event_slug is not null then
    select * into v_event from public.events where slug = p_event_slug;
    if found then
      select * into v_registration
      from public.event_registrations
      where athlete_id = v_athlete.id and event_id = v_event.id and status <> 'cancelada';
      if v_registration.id is not null then
        select * into v_checkin
        from public.check_ins
        where registration_id = v_registration.id
          and access_window_key = plu_private.competitor_access_window_key(clock_timestamp())
        order by scanned_at desc
        limit 1;
        v_schedule := plu_private.registration_schedule(v_registration);
      end if;
    end if;
  end if;

  v_registrations := plu_private.athlete_visible_registrations(v_athlete.id, 3);

  v_athlete_json := jsonb_build_object(
    'id', v_athlete.id,
    'full_name', v_athlete.full_name
  );

  if v_by_token then
    v_athlete_json := v_athlete_json || jsonb_build_object(
      'document_id', v_athlete.document_id,
      'birth_date', v_athlete.birth_date,
      'photo_path', v_athlete.photo_path
    );
  end if;

  return jsonb_build_object(
    'athlete', v_athlete_json,
    'membership', case when v_membership.id is null then null else jsonb_build_object(
      'id', v_membership.id,
      'year', v_membership.year,
      'status', v_membership.status,
      'start_date', v_membership.start_date,
      'expiration_date', v_membership.expiration_date,
      'member_code', v_membership.member_code
    ) end,
    'registration', case when v_registration.id is null then null else jsonb_build_object(
      'id', v_registration.id,
      'athlete_id', v_registration.athlete_id,
      'division', v_registration.division,
      'category', v_registration.category,
      'status', v_registration.status,
      'event_slug', v_event.slug,
      'event_title', v_event.title,
      'event_starts_at', v_event.starts_at,
      'event_ends_at', v_event.ends_at,
      'requires_membership', coalesce(v_event.requires_membership, true),
      'schedule', v_schedule,
      'check_in', case when v_checkin.id is null then null else jsonb_build_object(
        'id', v_checkin.id,
        'gate', v_checkin.gate,
        'scanned_at', v_checkin.scanned_at
      ) end
    ) end,
    'registrations', v_registrations
  );
end;
$$;

revoke all on function plu_private.get_membership_by_code_or_token(text, text)
  from public, anon, authenticated, service_role;
grant execute on function plu_private.get_membership_by_code_or_token(text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 5. Proyección pública del QR: sólo token, sin datos personales
-- ---------------------------------------------------------------------------
create or replace function public.get_membership_by_code_or_token(
  p_code text,
  p_event_slug text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_token uuid;
  v_result jsonb;
begin
  begin
    v_token := nullif(trim(p_code), '')::uuid;
  exception
    when invalid_text_representation then
      v_token := null;
  end;
  if v_token is null then
    raise exception 'Credencial no encontrada.' using errcode = 'PLU02';
  end if;

  v_result := plu_private.get_membership_by_code_or_token(v_token::text, p_event_slug);

  v_result := jsonb_set(
    v_result,
    '{athlete}',
    (v_result -> 'athlete') - 'document_id' - 'birth_date' - 'photo_path'
  );

  if jsonb_typeof(v_result #> '{registration,check_in}') = 'object' then
    v_result := jsonb_set(
      v_result,
      '{registration,check_in}',
      (v_result #> '{registration,check_in}') - 'gate'
    );
  end if;

  if jsonb_typeof(v_result -> 'registrations') = 'array' then
    v_result := jsonb_set(
      v_result,
      '{registrations}',
      coalesce((
        select jsonb_agg(
          case
            when jsonb_typeof(item -> 'check_in') = 'object'
              then jsonb_set(item, '{check_in}', (item -> 'check_in') - 'gate')
            else item
          end
          order by ordinality
        )
        from jsonb_array_elements(v_result -> 'registrations') with ordinality as entries(item, ordinality)
      ), '[]'::jsonb)
    );
  end if;

  return v_result;
end;
$$;

revoke all on function public.get_membership_by_code_or_token(text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.get_membership_by_code_or_token(text, text)
  to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Rotar la credencial cierra también el QR legado de la afiliación
-- ---------------------------------------------------------------------------
-- Con el default en una firma nueva, la de 2 argumentos tiene que irse: si
-- convivieran, una llamada con nombres de 2 argumentos sería ambigua.
drop function if exists public.staff_rotate_athlete_credential_token(uuid, text);

create or replace function public.staff_rotate_athlete_credential_token(
  p_athlete_id uuid,
  p_actor text,
  p_actor_type text default 'staff'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_athlete public.athletes;
  v_legacy int;
begin
  if p_actor_type not in ('staff', 'athlete') then
    raise exception 'Tipo de actor inválido.' using errcode = 'PLU01';
  end if;

  update public.athletes
  set credential_token = gen_random_uuid(), updated_at = now()
  where id = p_athlete_id
  returning * into v_athlete;

  if not found then
    raise exception 'Atleta no encontrado.' using errcode = 'PLU02';
  end if;

  update public.memberships
  set qr_token = gen_random_uuid(), updated_at = now()
  where athlete_id = p_athlete_id;
  get diagnostics v_legacy = row_count;

  perform plu_private.record_domain_audit(
    'athlete.credential_rotated', 'athlete', p_athlete_id::text, p_actor_type, p_actor,
    jsonb_build_object('fullName', v_athlete.full_name, 'legacyTokensRotated', v_legacy),
    v_athlete.organization_id
  );

  return jsonb_build_object('athlete', jsonb_build_object(
    'id', v_athlete.id,
    'full_name', v_athlete.full_name,
    'credential_token', v_athlete.credential_token
  ));
end;
$$;

revoke all on function public.staff_rotate_athlete_credential_token(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.staff_rotate_athlete_credential_token(uuid, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 7. Código de puerta con bytes criptográficos
-- ---------------------------------------------------------------------------
-- Dos bytes por carácter: 65536 mod 31 deja un sesgo menor a 0,05 %.
create or replace function public.generate_ticket_gate_code()
returns text
language plpgsql
volatile
as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  bytes bytea := extensions.gen_random_bytes(12);
  raw text := '';
begin
  for i in 0..5 loop
    raw := raw || substr(
      alphabet,
      1 + ((get_byte(bytes, i * 2) * 256 + get_byte(bytes, i * 2 + 1)) % length(alphabet)),
      1
    );
  end loop;
  return substr(raw, 1, 3) || '-' || substr(raw, 4, 3);
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Verificación
-- ---------------------------------------------------------------------------
do $verify$
begin
  if has_function_privilege('anon', 'plu_private.get_membership_by_code_or_token(text,text)', 'execute') then
    raise exception 'anon no puede ejecutar la credencial privilegiada.';
  end if;
  if not has_function_privilege('anon', 'public.get_membership_by_code_or_token(text,text)', 'execute') then
    raise exception 'La verificación pública del QR tiene que seguir abierta.';
  end if;
  if to_regprocedure('public.staff_rotate_athlete_credential_token(uuid,text)') is not null then
    raise exception 'Quedó la firma vieja de la rotación.';
  end if;
  if public.generate_ticket_gate_code() !~ '^[A-HJKMNP-Z2-9]{3}-[A-HJKMNP-Z2-9]{3}$' then
    raise exception 'El código de puerta no respeta el alfabeto.';
  end if;
end
$verify$;
