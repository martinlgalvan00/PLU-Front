-- Entrenadores y entrada en calor — PLU ARG
--
-- Un competidor entra al predio todos los días del meet con su credencial
-- (20271116120000). La entrada en calor es otra cosa: es para quien compite ESE
-- día y para quien lo entrena. Hasta ahora la credencial de competidor pasaba
-- por la entrada en calor cualquier día, y con un único ingreso diario para
-- todas las zonas: si entraba por la puerta a la mañana, en calor salía "ya
-- ingresó hoy".
--
-- Dos fuentes de quién entrena a quién:
--   1. Lo que DECLARA el atleta en su perfil (`athletes.coach_*`): una persona
--      de la base, un nombre escrito a mano, o "me entreno solo/a". Se le pide
--      a todos con un aviso en Mi cuenta. Es un dato del perfil: no habilita
--      nada por sí solo.
--   2. Lo que VALIDA el staff en el pesaje de cada torneo
--      (`event_registration_coaches`): hasta 3 personas de la base, buscadas
--      por nombre (tolera apodos y tildes: "emma" encuentra "Emanuel"). Esa es
--      la fuente que abre la entrada en calor.
--
-- Entrada en calor (zona `athletes_coaches`):
--   * Ingreso aparte, clave `warmup:event_day:YYYY-MM-DD`: no choca con la puerta.
--   * Entra quien compite ese día, o quien fue validado como entrenador de
--     alguien que compite ese día y también está inscripto en el torneo (su
--     credencial de competidor suma la zona: no necesita otro QR).
--   * Sin grilla cargada (inscripción sin día asignado) no se bloquea: no hay
--     con qué decidir y dejar afuera a un competidor es peor. La puerta lo dice.

create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------------
-- Tabla de validados (va primero: el buscador cuenta a quién entrena cada uno)
-- ---------------------------------------------------------------------------
-- La primera versión (sólo Docker local, nunca en la base real) vinculaba
-- inscripción con inscripción. Ahora el entrenador es una PERSONA de la base:
-- puede no estar inscripta en el torneo (queda validado igual) y, si se
-- inscribe después, su credencial suma la entrada en calor sin recargar nada.
do $reshape$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'event_registration_coaches'
      and column_name = 'coach_registration_id'
  ) then
    drop table public.event_registration_coaches;
  end if;
end;
$reshape$;

create table if not exists public.event_registration_coaches (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  organization_id uuid,
  -- El competidor entrenado.
  registration_id uuid not null references public.event_registrations(id) on delete cascade,
  -- Su entrenador: una persona de la base.
  coach_athlete_id uuid not null references public.athletes(id) on delete cascade,
  source text not null default 'weigh_in' check (source in ('weigh_in', 'staff')),
  created_by text,
  created_at timestamptz not null default now(),
  constraint event_registration_coaches_pair unique (registration_id, coach_athlete_id)
);

create index if not exists event_registration_coaches_coach_idx
  on public.event_registration_coaches (event_id, coach_athlete_id);
create index if not exists event_registration_coaches_event_idx
  on public.event_registration_coaches (event_id);

-- Sólo el servidor (service_role) lee y escribe. Sin policies: nadie más.
alter table public.event_registration_coaches enable row level security;
revoke all on public.event_registration_coaches from anon, authenticated;

comment on table public.event_registration_coaches is
  'Entrenadores de cada competidor validados por el staff en el pesaje. Habilita al entrenador (si está inscripto en el torneo) la entrada en calor los días en que compite su atleta.';

-- ---------------------------------------------------------------------------
-- 1. Lo que declara el atleta en su perfil (columnas)
-- ---------------------------------------------------------------------------
-- Van antes que la búsqueda: `coach_candidates` es SQL y Postgres valida las
-- columnas al crearla (en una base sin estas columnas fallaba).
alter table public.athletes
  add column if not exists coach_athlete_id uuid references public.athletes(id) on delete set null,
  add column if not exists coach_name text,
  add column if not exists coach_self_coached boolean not null default false,
  add column if not exists coach_answered_at timestamptz;

alter table public.athletes drop constraint if exists athletes_coach_not_self;
alter table public.athletes
  add constraint athletes_coach_not_self check (coach_athlete_id is null or coach_athlete_id <> id);

alter table public.athletes drop constraint if exists athletes_coach_name_length;
alter table public.athletes
  add constraint athletes_coach_name_length
  check (coach_name is null or char_length(coach_name) between 2 and 120);

-- "Me entreno solo/a" y un entrenador a la vez no tiene sentido.
alter table public.athletes drop constraint if exists athletes_coach_self_or_named;
alter table public.athletes
  add constraint athletes_coach_self_or_named
  check (not coach_self_coached or (coach_athlete_id is null and coach_name is null));

-- Quien ya había cargado un entrenador ya respondió: no le vuelve el aviso.
update public.athletes
set coach_answered_at = coalesce(updated_at, now())
where coach_answered_at is null
  and (coach_name is not null or coach_self_coached);

create index if not exists athletes_coach_athlete_idx
  on public.athletes (coach_athlete_id) where coach_athlete_id is not null;

comment on column public.athletes.coach_athlete_id is
  'Entrenador/a DECLARADO por el atleta, elegido de la base (opcional). No habilita accesos.';
comment on column public.athletes.coach_name is
  'Entrenador/a declarado tal como se muestra: el nombre de coach_athlete_id o texto libre.';
comment on column public.athletes.coach_self_coached is
  'El atleta declaró que se entrena solo/a.';
comment on column public.athletes.coach_answered_at is
  'Cuándo respondió la pregunta del entrenador (null = no respondió: se le muestra el aviso).';

-- ---------------------------------------------------------------------------
-- 0. Búsqueda de personas por nombre
-- ---------------------------------------------------------------------------
-- Minúsculas y sin tildes, para comparar "Castelli" con "castelli" y
-- "Julián" con "julian". `translate` y no `unaccent`: alcanza para el español
-- y no suma otra extensión.
create or replace function plu_private.person_search_key(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = public
as $$
  select translate(
    lower(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g'))),
    'áàäâãéèëêíìïîóòöôõúùüûñç',
    'aaaaaeeeeiiiiooooouuuunc'
  );
$$;
revoke all on function plu_private.person_search_key(text) from public, anon, authenticated;

-- Candidatos a entrenador de una organización. Ordena por:
--   1. alguna palabra del nombre empieza con lo tipeado ("cas" → Castelli),
--   2. parecido (trigramas: "emma" ~ "emanuel"),
--   3. cuántos atletas ya lo nombran como entrenador (declarado o validado):
--      si muchos ponen a Emanuel, Emanuel sube.
-- Devuelve sólo nombre, equipo y ciudad: ni DNI, ni mail, ni teléfono.
create or replace function plu_private.coach_candidates(
  p_organization_id uuid,
  p_query text,
  p_exclude_athlete_id uuid,
  p_limit int
)
returns table (
  id uuid,
  full_name text,
  gym text,
  city text,
  coached_count int
)
language sql
stable
security definer
set search_path = public, extensions
as $$
  with q as (
    select plu_private.person_search_key(p_query) as term
  ),
  coached as (
    select coach_id, count(distinct athlete_id)::int as n
    from (
      select a.coach_athlete_id as coach_id, a.id as athlete_id
      from public.athletes a
      where a.coach_athlete_id is not null
      union all
      select l.coach_athlete_id, r.athlete_id
      from public.event_registration_coaches l
      join public.event_registrations r on r.id = l.registration_id
    ) s
    group by coach_id
  ),
  scored as (
    select a.id, a.full_name, nullif(a.gym, '') as gym, nullif(a.city, '') as city,
           coalesce(c.n, 0) as coached_count,
           (plu_private.person_search_key(a.full_name) like q.term || '%'
             or plu_private.person_search_key(a.full_name) like '% ' || q.term || '%') as prefix,
           extensions.word_similarity(q.term, plu_private.person_search_key(a.full_name)) as similarity
    from public.athletes a
    cross join q
    left join coached c on c.coach_id = a.id
    where char_length(q.term) >= 3
      and a.id is distinct from p_exclude_athlete_id
      and a.organization_id is not distinct from p_organization_id
      and a.full_name is not null
  )
  select id, full_name, gym, city, coached_count
  from scored
  where prefix or similarity >= 0.35
  order by prefix desc,
           similarity + least(coached_count, 20) * 0.02 desc,
           full_name
  limit least(greatest(coalesce(p_limit, 8), 1), 8);
$$;
revoke all on function plu_private.coach_candidates(uuid, text, uuid, int) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1b. Guardar y buscar desde el perfil
-- ---------------------------------------------------------------------------
-- Guarda la respuesta del perfil. Con persona de la base, el nombre sale de su
-- ficha (no del cliente); sin persona, texto libre; o "me entreno solo/a".
-- Todo nulo y sin "solo/a" = borra la respuesta (vuelve a aparecer el aviso).
drop function if exists public.athlete_set_coach(uuid, uuid, text);
create or replace function public.athlete_set_coach(
  p_athlete_id uuid,
  p_coach_athlete_id uuid,
  p_coach_name text,
  p_self_coached boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_athlete public.athletes;
  v_coach public.athletes;
  v_name text := nullif(btrim(regexp_replace(coalesce(p_coach_name, ''), '[[:cntrl:]]', '', 'g')), '');
  v_self boolean := coalesce(p_self_coached, false);
  v_answered timestamptz;
begin
  select * into v_athlete from public.athletes where id = p_athlete_id for update;
  if not found then
    raise exception 'Atleta no encontrado.' using errcode = 'PLU02';
  end if;

  if v_self and (p_coach_athlete_id is not null or v_name is not null) then
    raise exception 'Elegí un entrenador o "Me entreno solo/a", no las dos.' using errcode = 'PLU01';
  end if;

  if p_coach_athlete_id is not null then
    if p_coach_athlete_id = p_athlete_id then
      raise exception 'No podés elegirte a vos.' using errcode = 'PLU01';
    end if;
    select * into v_coach
    from public.athletes
    where id = p_coach_athlete_id
      and organization_id is not distinct from v_athlete.organization_id;
    if not found then
      raise exception 'No encontramos a esa persona.' using errcode = 'PLU02';
    end if;
    v_name := v_coach.full_name;
  elsif v_name is not null and char_length(v_name) not between 2 and 120 then
    raise exception 'El nombre del entrenador debe tener entre 2 y 120 caracteres.' using errcode = 'PLU01';
  end if;

  v_answered := case when v_self or v_name is not null then now() else null end;

  update public.athletes
  set coach_athlete_id = p_coach_athlete_id,
      coach_name = v_name,
      coach_self_coached = v_self,
      coach_answered_at = v_answered,
      updated_at = now()
  where id = p_athlete_id;

  return jsonb_build_object(
    'coach_athlete_id', p_coach_athlete_id,
    'coach_name', v_name,
    'coach_self_coached', v_self,
    'coach_answered_at', v_answered
  );
end $$;

revoke all on function public.athlete_set_coach(uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.athlete_set_coach(uuid, uuid, text, boolean) to service_role;

-- Buscador del perfil. Mínimo 3 letras, a lo sumo 8 resultados, la misma
-- organización, sin la propia persona.
create or replace function public.athlete_coach_search(
  p_athlete_id uuid,
  p_query text,
  p_limit int default 8
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'full_name', c.full_name,
    'gym', c.gym,
    'city', c.city,
    'coached_count', c.coached_count
  )), '[]'::jsonb)
  from public.athletes me
  cross join lateral plu_private.coach_candidates(me.organization_id, p_query, me.id, p_limit) c
  where me.id = p_athlete_id;
$$;

revoke all on function public.athlete_coach_search(uuid, text, int) from public, anon, authenticated;
grant execute on function public.athlete_coach_search(uuid, text, int) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Lo que valida el staff en el pesaje (la tabla está arriba)
-- ---------------------------------------------------------------------------
-- La pregunta del pesaje es obligatoria: "sin entrenador" también es una
-- respuesta. Sin esta marca no se distingue "no tiene" de "no se preguntó".
alter table public.event_registrations
  add column if not exists coaches_confirmed_at timestamptz,
  add column if not exists coaches_confirmed_by text;

comment on column public.event_registrations.coaches_confirmed_at is
  'Cuándo el staff respondió en el pesaje quién lo entrena (lista vacía = sin entrenador).';

-- Inscripción del entrenador en el MISMO torneo (si la tiene y no está
-- cancelada): es la credencial que suma la entrada en calor.
create or replace function plu_private.coach_registration_in_event(
  p_event_id uuid,
  p_coach_athlete_id uuid
)
returns uuid
language sql
stable
set search_path = public
as $$
  select r.id
  from public.event_registrations r
  where r.event_id = p_event_id
    and r.athlete_id = p_coach_athlete_id
    and r.status <> 'cancelada'
  order by (r.status = 'confirmada') desc, r.created_at
  limit 1;
$$;
revoke all on function plu_private.coach_registration_in_event(uuid, uuid) from public, anon, authenticated;

-- Reemplaza la lista de entrenadores de un competidor (el formulario del
-- pesaje manda la lista completa). Hasta 3 personas de la misma organización;
-- lista vacía = "sin entrenador". Marca la pregunta como respondida.
drop function if exists public.staff_set_registration_coaches(uuid, uuid[], text, text);
create or replace function public.staff_set_registration_coaches(
  p_registration_id uuid,
  p_coach_athlete_ids uuid[],
  p_source text,
  p_actor text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_registration public.event_registrations;
  v_athlete public.athletes;
  v_ids uuid[];
  v_before uuid[];
  v_invalid int;
  v_source text := coalesce(nullif(p_source, ''), 'weigh_in');
begin
  if v_source not in ('weigh_in', 'staff') then
    raise exception 'Origen inválido.' using errcode = 'PLU01';
  end if;

  select * into v_registration
  from public.event_registrations
  where id = p_registration_id
  for update;
  if not found then
    raise exception 'Inscripción no encontrada.' using errcode = 'PLU02';
  end if;
  if v_registration.status = 'cancelada' then
    raise exception 'La inscripción está cancelada.' using errcode = 'PLU05';
  end if;
  select * into v_athlete from public.athletes where id = v_registration.athlete_id;

  select coalesce(array_agg(distinct x), array[]::uuid[]) into v_ids
  from unnest(coalesce(p_coach_athlete_ids, array[]::uuid[])) as x
  where x is not null;

  if cardinality(v_ids) > 3 then
    raise exception 'Hasta 3 entrenadores por competidor.' using errcode = 'PLU01';
  end if;
  if v_registration.athlete_id = any(v_ids) then
    raise exception 'Un competidor no puede ser su propio entrenador.' using errcode = 'PLU01';
  end if;

  select count(*) into v_invalid
  from unnest(v_ids) as x
  where not exists (
    select 1 from public.athletes a
    where a.id = x
      and a.organization_id is not distinct from v_athlete.organization_id
  );
  if v_invalid > 0 then
    raise exception 'No encontramos a ese entrenador en la base.' using errcode = 'PLU02';
  end if;

  select coalesce(array_agg(coach_athlete_id order by coach_athlete_id), array[]::uuid[])
  into v_before
  from public.event_registration_coaches
  where registration_id = p_registration_id;

  delete from public.event_registration_coaches
  where registration_id = p_registration_id
    and not (coach_athlete_id = any(v_ids));

  insert into public.event_registration_coaches(
    event_id, organization_id, registration_id, coach_athlete_id, source, created_by
  )
  select v_registration.event_id, v_registration.organization_id, p_registration_id, x,
         v_source, left(p_actor, 200)
  from unnest(v_ids) as x
  on conflict (registration_id, coach_athlete_id) do nothing;

  update public.event_registrations
  set coaches_confirmed_at = now(),
      coaches_confirmed_by = left(p_actor, 200)
  where id = p_registration_id;

  insert into public.domain_audit_logs(
    action, entity_type, entity_id, actor_type, actor_id, metadata
  ) values (
    'registration.coaches_set', 'event_registration', p_registration_id::text,
    'staff', p_actor,
    jsonb_build_object(
      'eventId', v_registration.event_id,
      'source', v_source,
      'before', to_jsonb(v_before),
      'after', to_jsonb(v_ids),
      'declared', jsonb_build_object(
        'coachAthleteId', v_athlete.coach_athlete_id,
        'coachName', v_athlete.coach_name,
        'selfCoached', v_athlete.coach_self_coached
      )
    )
  );

  return public.staff_list_registration_coaches(v_registration.event_id, p_registration_id);
end $$;

-- Vínculos de un evento (o de una inscripción), con nombres y si el
-- entrenador está inscripto en el torneo (= su credencial abre la calor).
drop function if exists public.staff_list_registration_coaches(uuid, uuid);
create or replace function public.staff_list_registration_coaches(
  p_event_id uuid,
  p_registration_id uuid default null
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'registration_id', l.registration_id,
    'coach_athlete_id', l.coach_athlete_id,
    'coach_name', ca.full_name,
    'coach_gym', nullif(ca.gym, ''),
    'coach_registration_id', plu_private.coach_registration_in_event(l.event_id, l.coach_athlete_id),
    'source', l.source,
    'created_by', l.created_by,
    'created_at', l.created_at
  ) order by l.created_at), '[]'::jsonb)
  from public.event_registration_coaches l
  join public.athletes ca on ca.id = l.coach_athlete_id
  where l.event_id = p_event_id
    and (p_registration_id is null or l.registration_id = p_registration_id);
$$;

revoke all on function public.staff_set_registration_coaches(uuid, uuid[], text, text) from public, anon, authenticated;
grant execute on function public.staff_set_registration_coaches(uuid, uuid[], text, text) to service_role;
revoke all on function public.staff_list_registration_coaches(uuid, uuid) from public, anon, authenticated;
grant execute on function public.staff_list_registration_coaches(uuid, uuid) to service_role;

-- Buscador del pesaje: personas de la base (no sólo inscriptos), con si están
-- inscriptas en este torneo.
create or replace function public.staff_event_coach_search(
  p_event_id uuid,
  p_registration_id uuid,
  p_query text
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'full_name', c.full_name,
    'gym', c.gym,
    'city', c.city,
    'coached_count', c.coached_count,
    'registration_id', plu_private.coach_registration_in_event(e.id, c.id)
  )), '[]'::jsonb)
  from public.events e
  cross join lateral plu_private.coach_candidates(
    e.organization_id,
    p_query,
    (select r.athlete_id from public.event_registrations r
      where r.id = p_registration_id and r.event_id = e.id),
    8
  ) c
  where e.id = p_event_id;
$$;
revoke all on function public.staff_event_coach_search(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.staff_event_coach_search(uuid, uuid, text) to service_role;

-- Lo que declaró cada competidor (para proponerlo en el pesaje) y si la
-- pregunta del pesaje ya se respondió. Si escribió el nombre a mano y hay una
-- persona de la base con ese mismo nombre, se propone esa persona.
drop function if exists public.staff_event_coach_suggestions(uuid);
create or replace function public.staff_event_coach_suggestions(p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'registration_id', r.id,
    'coach_name', a.coach_name,
    'coach_athlete_id', coalesce(a.coach_athlete_id, by_name.id),
    'coach_linked', a.coach_athlete_id is not null,
    'coach_self_coached', a.coach_self_coached,
    'coach_registration_id', plu_private.coach_registration_in_event(
      r.event_id, coalesce(a.coach_athlete_id, by_name.id)
    ),
    'coaches_confirmed_at', r.coaches_confirmed_at
  )), '[]'::jsonb)
  from public.event_registrations r
  join public.athletes a on a.id = r.athlete_id
  left join lateral (
    select p.id
    from public.athletes p
    where a.coach_athlete_id is null
      and a.coach_name is not null
      and p.id <> a.id
      and p.organization_id is not distinct from a.organization_id
      and plu_private.person_search_key(p.full_name) = plu_private.person_search_key(a.coach_name)
    order by p.created_at
    limit 1
  ) by_name on true
  where r.event_id = p_event_id
    and r.status <> 'cancelada'
    and (a.coach_name is not null or a.coach_self_coached or r.coaches_confirmed_at is not null);
$$;
revoke all on function public.staff_event_coach_suggestions(uuid) from public, anon, authenticated;
grant execute on function public.staff_event_coach_suggestions(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. ¿Entra hoy a la entrada en calor?
-- ---------------------------------------------------------------------------
create or replace function plu_private.warmup_access_window_key(p_at timestamptz)
returns text
language sql
stable
set search_path = public
as $$
  select 'warmup:' || plu_private.competitor_access_window_key(p_at);
$$;
revoke all on function plu_private.warmup_access_window_key(timestamptz) from public, anon, authenticated;

-- reason: competes (compite hoy) | coach (entrena a alguien que compite hoy)
--         | no_schedule (sin día asignado: no se bloquea) | not_today
-- "Entrena" = validado en el pesaje de ESTE torneo como entrenador de un
-- competidor confirmado. Lo declarado en el perfil no cuenta.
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
  v_at timestamptz := coalesce(p_at, clock_timestamp());
  v_today date := (v_at at time zone 'America/Argentina/Buenos_Aires')::date;
  v_registration public.event_registrations;
  v_own_day date;
  v_coaching jsonb;
  v_coaching_today boolean;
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

  v_reason := case
    when v_own_day = v_today then 'competes'
    when v_coaching_today then 'coach'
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
    'check_in', case when v_checkin.id is null then null else jsonb_build_object(
      'id', v_checkin.id, 'gate', v_checkin.gate, 'scanned_at', v_checkin.scanned_at
    ) end
  );
end $$;
revoke all on function plu_private.registration_warmup_access(uuid, timestamptz) from public, anon, authenticated;

-- La lee el servidor para la tarjeta de la puerta (sólo staff: dice a quién entrena).
create or replace function public.staff_registration_warmup_access(p_registration_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select plu_private.registration_warmup_access(p_registration_id, clock_timestamp());
$$;
revoke all on function public.staff_registration_warmup_access(uuid) from public, anon, authenticated;
grant execute on function public.staff_registration_warmup_access(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Ingreso del competidor, ahora por zona
-- ---------------------------------------------------------------------------
-- La firma de 3 argumentos se reemplaza por una de 4 con default: si
-- convivieran, una llamada con nombres de 3 argumentos sería ambigua.
drop function if exists public.staff_check_in_registration(uuid, text, text);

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
      and coalesce(m.start_date, current_date) <= current_date
      and coalesce(m.expiration_date, current_date - 1) >= current_date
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
-- 5. Torneos que piden el entrenador al inscribirse (p. ej. Virtus)
-- ---------------------------------------------------------------------------
-- Columna propia y no `rules`: `staff_upsert_event` reconstruye `rules` en cada
-- guardado del editor y la borraría. El upsert no la lista, así que la
-- conserva. Se prende desde el panel del evento.
alter table public.events
  add column if not exists registration_asks_coach boolean not null default false;

comment on column public.events.registration_asks_coach is
  'La inscripción a este torneo exige responder "¿Quién es tu entrenador/a?" antes de crear la orden.';

-- ---------------------------------------------------------------------------
-- 6. Verificación
-- ---------------------------------------------------------------------------
do $verify$
begin
  if to_regclass('public.event_registration_coaches') is null then
    raise exception 'Falta event_registration_coaches.';
  end if;
  if to_regprocedure('public.staff_check_in_registration(uuid,text,text,text)') is null then
    raise exception 'Falta staff_check_in_registration con zona.';
  end if;
  if to_regprocedure('public.staff_check_in_registration(uuid,text,text)') is not null then
    raise exception 'Quedó la firma vieja de staff_check_in_registration.';
  end if;
  if to_regprocedure('public.athlete_set_coach(uuid,uuid,text,boolean)') is null then
    raise exception 'Falta athlete_set_coach con "me entreno solo/a".';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'event_registration_coaches'
      and column_name = 'coach_athlete_id'
  ) then
    raise exception 'event_registration_coaches tiene que vincular personas (coach_athlete_id).';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'events'
      and column_name = 'registration_asks_coach'
  ) then
    raise exception 'Falta events.registration_asks_coach.';
  end if;
end;
$verify$;
