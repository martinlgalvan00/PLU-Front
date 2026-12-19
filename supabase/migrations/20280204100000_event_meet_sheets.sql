-- Estado de la planilla de un meet: borrador o publicada.
--
-- Hasta acá, importar filas en event_meet_results alcanzaba para que el
-- público las viera si el evento estaba publicado. Esta hoja separa la carga
-- de la publicación: el staff revisa en borrador y recién ahí publica.
-- Las planillas que ya tenían filas se marcan publicadas para no ocultar
-- lo que el sitio ya mostraba.

create table public.event_meet_sheets (
  event_id uuid primary key references public.events (id) on delete cascade,
  status text not null default 'draft',
  row_count int not null default 0,
  imported_at timestamptz,
  imported_by text,
  published_at timestamptz,
  published_by text,
  source text not null default 'liftingcast',
  constraint event_meet_sheets_status_check check (status in ('draft', 'published')),
  constraint event_meet_sheets_row_count_check check (row_count >= 0)
);

alter table public.event_meet_sheets enable row level security;
revoke all on public.event_meet_sheets from anon, authenticated;

insert into public.event_meet_sheets (
  event_id, status, row_count, imported_at, published_at, source
)
select
  r.event_id,
  'published',
  count(*)::int,
  min(r.created_at),
  min(r.created_at),
  'liftingcast'
from public.event_meet_results r
group by r.event_id
on conflict (event_id) do nothing;

drop function if exists public.replace_event_meet_results(uuid, jsonb);

create or replace function public.replace_event_meet_results(
  p_event_id uuid,
  p_rows jsonb,
  p_actor text default null
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  inserted int;
begin
  if p_event_id is null or not exists (select 1 from public.events where id = p_event_id) then
    raise exception 'No encontramos ese evento.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'No hay filas válidas para guardar.' using errcode = 'P0001';
  end if;
  if not exists (
    select 1
    from jsonb_to_recordset(p_rows) as r(athlete_name text, total_kg numeric)
    where nullif(btrim(r.athlete_name), '') is not null
      and r.total_kg is not null
      and r.total_kg > 0
  ) then
    raise exception 'No hay filas válidas para guardar.' using errcode = 'P0001';
  end if;

  delete from public.event_meet_results where event_id = p_event_id;

  insert into public.event_meet_results (
    event_id, athlete_name, sex, age, division, category,
    bodyweight_kg, equipment, team_name, place,
    squat1_kg, squat2_kg, squat3_kg,
    bench1_kg, bench2_kg, bench3_kg,
    deadlift1_kg, deadlift2_kg, deadlift3_kg,
    best_squat_kg, best_bench_kg, best_deadlift_kg,
    total_kg, formula, source
  )
  select
    p_event_id,
    btrim(r.athlete_name),
    nullif(btrim(r.sex), ''),
    r.age,
    nullif(btrim(r.division), ''),
    nullif(btrim(r.category), ''),
    r.bodyweight_kg,
    nullif(btrim(r.equipment), ''),
    nullif(btrim(r.team_name), ''),
    r.place,
    r.squat1_kg, r.squat2_kg, r.squat3_kg,
    r.bench1_kg, r.bench2_kg, r.bench3_kg,
    r.deadlift1_kg, r.deadlift2_kg, r.deadlift3_kg,
    r.best_squat_kg, r.best_bench_kg, r.best_deadlift_kg,
    r.total_kg,
    coalesce(nullif(btrim(r.formula), ''), 'dots'),
    coalesce(nullif(btrim(r.source), ''), 'liftingcast')
  from jsonb_to_recordset(p_rows) as r(
    athlete_name text,
    sex text,
    age int,
    division text,
    category text,
    bodyweight_kg numeric,
    equipment text,
    team_name text,
    place int,
    squat1_kg numeric,
    squat2_kg numeric,
    squat3_kg numeric,
    bench1_kg numeric,
    bench2_kg numeric,
    bench3_kg numeric,
    deadlift1_kg numeric,
    deadlift2_kg numeric,
    deadlift3_kg numeric,
    best_squat_kg numeric,
    best_bench_kg numeric,
    best_deadlift_kg numeric,
    total_kg numeric,
    formula text,
    source text
  )
  where nullif(btrim(r.athlete_name), '') is not null
    and r.total_kg is not null
    and r.total_kg > 0;

  get diagnostics inserted = row_count;
  if inserted = 0 then
    raise exception 'No hay filas válidas para guardar.' using errcode = 'P0001';
  end if;

  insert into public.event_meet_sheets (
    event_id, status, row_count, imported_at, imported_by, published_at, published_by, source
  )
  values (
    p_event_id, 'draft', inserted, now(), nullif(btrim(p_actor), ''), null, null, 'liftingcast'
  )
  on conflict (event_id) do update
    set status = 'draft',
        row_count = excluded.row_count,
        imported_at = excluded.imported_at,
        imported_by = excluded.imported_by,
        published_at = null,
        published_by = null,
        source = excluded.source;

  return inserted;
end;
$$;

revoke all on function public.replace_event_meet_results(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.replace_event_meet_results(uuid, jsonb, text) to service_role;

create or replace function public.publish_event_meet_sheet(p_event_id uuid, p_actor text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  current_status text;
  current_rows int;
begin
  if p_event_id is null or not exists (select 1 from public.events where id = p_event_id) then
    raise exception 'No encontramos ese evento.' using errcode = 'P0001';
  end if;

  select status, row_count
    into current_status, current_rows
  from public.event_meet_sheets
  where event_id = p_event_id;

  if current_status is null or current_rows < 1 then
    raise exception 'No hay una planilla para publicar.' using errcode = 'P0001';
  end if;

  update public.event_meet_sheets
    set status = 'published',
        published_at = now(),
        published_by = nullif(btrim(p_actor), '')
  where event_id = p_event_id;

  return 'published';
end;
$$;

revoke all on function public.publish_event_meet_sheet(uuid, text) from public, anon, authenticated;
grant execute on function public.publish_event_meet_sheet(uuid, text) to service_role;

create or replace function public.unpublish_event_meet_sheet(p_event_id uuid, p_actor text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  current_status text;
begin
  if p_event_id is null or not exists (select 1 from public.events where id = p_event_id) then
    raise exception 'No encontramos ese evento.' using errcode = 'P0001';
  end if;

  select status
    into current_status
  from public.event_meet_sheets
  where event_id = p_event_id;

  if current_status is null then
    raise exception 'No hay una planilla para retirar.' using errcode = 'P0001';
  end if;

  update public.event_meet_sheets
    set status = 'draft',
        published_at = null,
        published_by = null
  where event_id = p_event_id;

  -- Quién la retiró: antes el parámetro llegaba y no se usaba.
  insert into public.domain_audit_logs(action, entity_type, entity_id, actor_type, actor_id, metadata)
  values ('event_meet_sheet.unpublished', 'event', p_event_id::text, 'staff', nullif(btrim(p_actor), ''),
    jsonb_build_object('previousStatus', current_status));

  return 'draft';
end;
$$;

revoke all on function public.unpublish_event_meet_sheet(uuid, text) from public, anon, authenticated;
grant execute on function public.unpublish_event_meet_sheet(uuid, text) to service_role;

create or replace function public.list_published_meet_slugs()
returns table (slug text)
language sql
stable
security definer
set search_path = public
as $$
  select e.slug
  from public.events e
  join public.event_meet_sheets s on s.event_id = e.id
  where e.published = true
    and s.status = 'published'
    and exists (
      select 1 from public.event_meet_results r where r.event_id = e.id
    )
  order by e.starts_at desc;
$$;

revoke all on function public.list_published_meet_slugs() from public, anon, authenticated;
grant execute on function public.list_published_meet_slugs() to service_role;

notify pgrst, 'reload schema';
