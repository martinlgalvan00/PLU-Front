-- Recordatorios por mail para elegir el talle de la remera — PLU ARG
--
-- Hasta tres mails por atleta y temporada: el aviso, un recordatorio a los 7
-- días y el último a los 21. Se cortan al elegir el talle.
--
-- La cuenta vive acá y no en `transactional_email_logs`: ese registro se purga
-- (`free_tier_storage_budget`) y la afiliación dura doce meses, así que contar
-- mails ahí volvía a empezar la serie.
--
-- Los plazos y el tope tienen que coincidir con `shared/membershipShirt.js`.

create table if not exists public.membership_shirt_reminders (
  athlete_id uuid not null references public.athletes(id) on delete cascade,
  season text not null check (char_length(season) between 1 and 20),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  sent_count smallint not null default 0 check (sent_count between 0 and 3),
  last_sent_at timestamptz,
  -- Un envío que falla no suma, pero pasa al final de la cola: si no, unos
  -- pocos mails rotos frenarían a todos los demás.
  last_attempt_at timestamptz not null default now(),
  primary key (athlete_id, season),
  constraint membership_shirt_reminders_sent_consistent check (
    (sent_count = 0) = (last_sent_at is null)
  )
);

comment on table public.membership_shirt_reminders is
  'Mails enviados para elegir el talle de la remera: uno por atleta y temporada.';

create index if not exists membership_shirt_reminders_org_idx
  on public.membership_shirt_reminders (organization_id);

alter table public.membership_shirt_reminders enable row level security;
revoke all on public.membership_shirt_reminders from public, anon, authenticated, service_role;

-- Afiliados con derecho que no eligieron talle y cuándo se les puede escribir.
-- `auto_at` es la fecha del envío automático; `manual_at`, desde cuándo lo
-- puede mandar el staff (48 horas después del último). Nulo: no se les escribe.
create or replace function plu_private.membership_shirt_reminder_queue(
  p_organization_id uuid,
  p_athlete_id uuid default null
)
returns table (
  athlete_id uuid,
  season text,
  full_name text,
  email text,
  undeliverable boolean,
  sent_count integer,
  last_sent_at timestamptz,
  last_attempt_at timestamptz,
  auto_at timestamptz,
  manual_at timestamptz
)
language sql
stable
set search_path = public
as $$
  with missing as (
    select c.athlete_id, c.season, a.full_name, lower(btrim(coalesce(a.email, ''))) as email,
      coalesce(r.sent_count, 0)::integer as sent_count, r.last_sent_at, r.last_attempt_at,
      -- Con dos temporadas a la vez, los mails de una espacian los de la otra.
      (
        select max(o.last_sent_at)
        from public.membership_shirt_reminders o
        where o.athlete_id = c.athlete_id and o.season <> c.season
      ) as other_sent_at
    from plu_private.membership_shirt_coverage(p_organization_id, p_athlete_id, true) c
    join public.athletes a on a.id = c.athlete_id
    left join public.membership_shirt_reminders r
      on r.athlete_id = c.athlete_id and r.season = c.season
    where c.eligible
      and not exists (
        select 1 from public.membership_shirts s
        where s.athlete_id = c.athlete_id and s.season = c.season
      )
  ),
  flagged as (
    select m.*,
      position('@' in m.email) <= 1
        or exists (select 1 from public.email_suppressions e where e.email = m.email) as undeliverable
    from missing m
  )
  select f.athlete_id, f.season, f.full_name, f.email, f.undeliverable, f.sent_count,
    f.last_sent_at, f.last_attempt_at,
    case when not f.undeliverable and f.sent_count < 3 then greatest(
      '-infinity'::timestamptz,
      f.last_sent_at + case f.sent_count when 1 then interval '7 days' else interval '14 days' end,
      f.other_sent_at + case f.sent_count when 0 then interval '30 days' else interval '7 days' end
    ) end,
    case when not f.undeliverable and f.sent_count < 3 then greatest(
      '-infinity'::timestamptz,
      f.last_sent_at + interval '48 hours',
      f.other_sent_at + interval '48 hours'
    ) end
  from flagged f;
$$;

revoke all on function plu_private.membership_shirt_reminder_queue(uuid, uuid) from public, anon, authenticated;

-- A quién escribirle ahora, uno por atleta. Reemplaza la versión de dos
-- parámetros: con las dos, PostgREST no sabría cuál llamar.
drop function if exists public.list_membership_shirt_reminders(uuid, integer);

create or replace function public.list_membership_shirt_reminders(
  p_organization_id uuid,
  p_limit integer default 10,
  p_manual boolean default false,
  p_season text default null,
  p_athlete_id uuid default null
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with due as (
    -- Primero se termina la serie empezada; después, la temporada más vieja.
    select distinct on (q.athlete_id) q.*
    from plu_private.membership_shirt_reminder_queue(p_organization_id, p_athlete_id) q
    where (p_season is null or q.season = p_season)
      and case when coalesce(p_manual, false) then q.manual_at else q.auto_at end <= now()
    order by q.athlete_id, (q.sent_count > 0) desc, q.season
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'athleteId', d.athlete_id,
    'season', d.season,
    'fullName', d.full_name,
    'email', d.email,
    'stage', d.sent_count + 1
  )), '[]'::jsonb)
  from (
    select * from due
    order by last_attempt_at nulls first, season, athlete_id
    limit least(greatest(coalesce(p_limit, 10), 1), 200)
  ) d;
$$;

-- Resultado de un intento. Repetirlo no suma: la etapa es la que se envió.
create or replace function public.record_membership_shirt_reminder(
  p_organization_id uuid,
  p_athlete_id uuid,
  p_season text,
  p_stage integer,
  p_sent boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.membership_shirt_reminders;
begin
  if p_stage is null or p_stage not between 1 and 3 or p_sent is null then
    raise exception 'Aviso de remera inválido.' using errcode = 'PLU01';
  end if;

  insert into public.membership_shirt_reminders as r
    (athlete_id, season, organization_id, sent_count, last_sent_at, last_attempt_at)
  select a.id, p_season, p_organization_id,
    case when p_sent then p_stage else 0 end,
    case when p_sent then now() end,
    now()
  from public.athletes a
  where a.id = p_athlete_id and a.organization_id = p_organization_id
  on conflict (athlete_id, season) do update
  set sent_count = greatest(r.sent_count, excluded.sent_count),
      last_sent_at = case
        when excluded.sent_count > r.sent_count then excluded.last_sent_at
        else r.last_sent_at
      end,
      last_attempt_at = now()
  returning * into v_row;

  if not found then
    raise exception 'No encontramos a ese atleta.' using errcode = 'PLU02';
  end if;
  return jsonb_build_object('sentCount', v_row.sent_count, 'lastSentAt', v_row.last_sent_at);
end;
$$;

-- Estado de los avisos para el panel. Sin mails ni nombres: se cruza con el
-- padrón que la pantalla ya tiene.
create or replace function public.staff_list_membership_shirt_reminders(p_organization_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'athleteId', q.athlete_id,
    'season', q.season,
    'sent', q.sent_count,
    'lastSentAt', q.last_sent_at,
    'nextAt', case when q.auto_at > now() then q.auto_at end,
    'canSend', coalesce(q.manual_at <= now(), false),
    'undeliverable', q.undeliverable
  )), '[]'::jsonb)
  from plu_private.membership_shirt_reminder_queue(p_organization_id) q;
$$;

revoke all on function public.list_membership_shirt_reminders(uuid, integer, boolean, text, uuid) from public, anon, authenticated;
revoke all on function public.record_membership_shirt_reminder(uuid, uuid, text, integer, boolean) from public, anon, authenticated;
revoke all on function public.staff_list_membership_shirt_reminders(uuid) from public, anon, authenticated;

grant execute on function public.list_membership_shirt_reminders(uuid, integer, boolean, text, uuid) to service_role;
grant execute on function public.record_membership_shirt_reminder(uuid, uuid, text, integer, boolean) to service_role;
grant execute on function public.staff_list_membership_shirt_reminders(uuid) to service_role;

notify pgrst, 'reload schema';
