-- "Soy entrenador/a": cada persona decide si aparece cuando otro atleta busca
-- a su entrenador. Re-ejecutable.
--
-- Antes el buscador del perfil (`athlete_coach_search`) devolvía a cualquier
-- atleta de la organización que coincidiera con el nombre: escribir tres
-- letras listaba a atletas que no entrenan a nadie. Ahora el buscador del
-- atleta sólo muestra a quien activó el switch en su perfil.
--
-- - Es opt-in: arranca apagado para todos (nadie aparece sin haberlo elegido).
-- - Un vínculo ya guardado (`athletes.coach_athlete_id`) no se toca: el perfil
--   lo sigue mostrando aunque esa persona no tenga el switch.
-- - El buscador del pesaje (staff) sigue viendo a toda la base, porque valida a
--   quien está en la sala; los que tienen el switch aparecen primero.

alter table public.athletes
  add column if not exists is_coach boolean not null default false,
  add column if not exists is_coach_updated_at timestamptz;

comment on column public.athletes.is_coach is
  'La persona eligió aparecer como entrenador/a en el buscador del perfil de otros atletas.';

-- La búsqueda gana un parámetro (sólo entrenadores) y devuelve la marca:
-- cambia la firma, así que se reemplaza la de 4 argumentos.
drop function if exists plu_private.coach_candidates(uuid, text, uuid, int, boolean);
create function plu_private.coach_candidates(
  p_organization_id uuid,
  p_query text,
  p_exclude_athlete_id uuid,
  p_limit int,
  p_only_coaches boolean
)
returns table (
  id uuid,
  full_name text,
  gym text,
  city text,
  coached_count int,
  is_coach boolean
)
language sql
stable
security definer
set search_path = public, extensions
as $$
  with q as (
    select k.term,
           -- `%`, `_` y `\` son comodines de LIKE: escapados, "%%%" busca eso
           -- y no devuelve a todos.
           replace(replace(replace(k.term, '\', '\\'), '%', '\%'), '_', '\_') as pattern
    from (select plu_private.person_search_key(p_query) as term) k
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
           a.is_coach,
           (plu_private.person_search_key(a.full_name) like q.pattern || '%' escape '\'
             or plu_private.person_search_key(a.full_name) like '% ' || q.pattern || '%' escape '\') as prefix,
           extensions.word_similarity(q.term, plu_private.person_search_key(a.full_name)) as similarity
    from public.athletes a
    cross join q
    left join coached c on c.coach_id = a.id
    where char_length(q.term) >= 3
      and a.id is distinct from p_exclude_athlete_id
      and a.organization_id is not distinct from p_organization_id
      and a.full_name is not null
      and (not coalesce(p_only_coaches, true) or a.is_coach)
  )
  select id, full_name, gym, city, coached_count, is_coach
  from scored
  where prefix or similarity >= 0.35
  order by prefix desc,
           is_coach desc,
           similarity + least(coached_count, 20) * 0.02 desc,
           full_name
  limit least(greatest(coalesce(p_limit, 8), 1), 8);
$$;
revoke all on function plu_private.coach_candidates(uuid, text, uuid, int, boolean) from public, anon, authenticated;

-- Buscador del perfil: sólo quien activó "Soy entrenador/a".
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
  cross join lateral plu_private.coach_candidates(me.organization_id, p_query, me.id, p_limit, true) c
  where me.id = p_athlete_id;
$$;
revoke all on function public.athlete_coach_search(uuid, text, int) from public, anon, authenticated;
grant execute on function public.athlete_coach_search(uuid, text, int) to service_role;

-- Buscador del pesaje: toda la base, con la marca para destacar entrenadores.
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
    'is_coach', c.is_coach,
    'registration_id', plu_private.coach_registration_in_event(e.id, c.id)
  )), '[]'::jsonb)
  from public.events e
  cross join lateral plu_private.coach_candidates(
    e.organization_id,
    p_query,
    (select r.athlete_id from public.event_registrations r
      where r.id = p_registration_id and r.event_id = e.id),
    8,
    false
  ) c
  where e.id = p_event_id;
$$;
revoke all on function public.staff_event_coach_search(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.staff_event_coach_search(uuid, uuid, text) to service_role;

-- Ya nadie usa la versión de 4 argumentos.
drop function if exists plu_private.coach_candidates(uuid, text, uuid, int);

do $verify$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'athletes' and column_name = 'is_coach'
  ) then
    raise exception 'Falta athletes.is_coach.';
  end if;
  if position('true) c' in pg_get_functiondef('public.athlete_coach_search(uuid, text, int)'::regprocedure)) = 0 then
    raise exception 'athlete_coach_search no filtra por "Soy entrenador/a".';
  end if;
  if to_regprocedure('plu_private.coach_candidates(uuid, text, uuid, int)') is not null then
    raise exception 'Quedó la versión vieja de coach_candidates.';
  end if;
end
$verify$;
