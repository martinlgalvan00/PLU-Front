-- Ajustes de la revisión de entrenadores (20271204100000). Re-ejecutable.
--
-- 1. Buscador: `%`, `_` y `\` entraban crudos al LIKE; "%%%" o "___" pasaban
--    el mínimo de 3 letras y devolvían a los 8 más nombrados.
-- 2. "Inscripto" en el pesaje contaba cualquier inscripción no cancelada, pero
--    la entrada en calor sólo abre con una CONFIRMADA (PLU05): el staff veía
--    "Inscripto" y después la credencial rebotaba.
-- 3. El nombre escrito a mano en el perfil se vinculaba con la persona más
--    antigua de ese nombre: con homónimos, "Confirmar" validaba a otra persona.
--    Ahora sólo se propone si hay exactamente una.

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

-- Inscripción CONFIRMADA del entrenador en el mismo torneo: la única que abre
-- la entrada en calor, así que es la única que se muestra como "Inscripto".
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
    and r.status = 'confirmada'
  order by r.created_at
  limit 1;
$$;
revoke all on function plu_private.coach_registration_in_event(uuid, uuid) from public, anon, authenticated;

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
    -- Sólo si el nombre es de UNA persona: con homónimos, "Confirmar" podía
    -- validar a quien no era. En ese caso el staff lo busca a mano.
    select (array_agg(p.id))[1] as id
    from public.athletes p
    where a.coach_athlete_id is null
      and a.coach_name is not null
      and p.id <> a.id
      and p.organization_id is not distinct from a.organization_id
      and plu_private.person_search_key(p.full_name) = plu_private.person_search_key(a.coach_name)
    having count(*) = 1
  ) by_name on true
  where r.event_id = p_event_id
    and r.status <> 'cancelada'
    and (a.coach_name is not null or a.coach_self_coached or r.coaches_confirmed_at is not null);
$$;
revoke all on function public.staff_event_coach_suggestions(uuid) from public, anon, authenticated;
grant execute on function public.staff_event_coach_suggestions(uuid) to service_role;

do $verify$
begin
  if position('escape' in pg_get_functiondef('plu_private.coach_candidates(uuid, text, uuid, int)'::regprocedure)) = 0 then
    raise exception 'coach_candidates sigue sin escapar los comodines.';
  end if;
  if position('cancelada' in pg_get_functiondef('plu_private.coach_registration_in_event(uuid, uuid)'::regprocedure)) > 0 then
    raise exception 'coach_registration_in_event sigue contando inscripciones sin confirmar.';
  end if;
  if position('count(*) = 1' in pg_get_functiondef('public.staff_event_coach_suggestions(uuid)'::regprocedure)) = 0 then
    raise exception 'staff_event_coach_suggestions sigue eligiendo entre homónimos.';
  end if;
end
$verify$;
