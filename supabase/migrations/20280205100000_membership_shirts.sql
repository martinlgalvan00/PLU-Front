-- Remera sin cargo para afiliados — PLU ARG
--
-- Toda persona con una afiliación activa (vigente o programada), sin importar
-- cómo se activó, tiene una remera sin cargo por temporada.
--
-- La fila se ata a (atleta, temporada) y no a la afiliación: borrar y volver a
-- cargar la afiliación del mismo año no habilita una segunda remera ni borra
-- una entrega ya hecha.
--
-- Solo la API accede, por RPC. La consulta pública del QR no la lee.
-- Los talles tienen que coincidir con `shared/membershipShirt.js`.

create table if not exists public.membership_shirts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  athlete_id uuid not null references public.athletes(id) on delete cascade,
  season text not null check (char_length(season) between 1 and 20),
  shirt_size text not null
    check (shirt_size in ('XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL')),
  delivered_at timestamptz,
  delivered_by text,
  -- Período sin ciclo pago (alta manual, cortesía) en el que se pidió. Si esa
  -- misma fila se reactiva más adelante, pisa sus fechas y solo esto recuerda
  -- que la remera se pidió a tiempo. Sin FK a propósito: borrar una afiliación
  -- no tiene que depender de esta tabla.
  manual_membership_id uuid,
  manual_covered_from date,
  manual_covered_until date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint membership_shirts_athlete_season_key unique (athlete_id, season),
  constraint membership_shirts_delivery_consistent check (
    (delivered_at is null) = (delivered_by is null)
  )
);

comment on table public.membership_shirts is
  'Remera sin cargo por afiliación: una por atleta y temporada.';

create index if not exists membership_shirts_org_season_idx
  on public.membership_shirts (organization_id, season);

alter table public.membership_shirts enable row level security;
revoke all on public.membership_shirts from public, anon, authenticated, service_role;
grant select on public.membership_shirts to service_role;

-- Temporadas cubiertas, una fila por (atleta, temporada).
--
-- `memberships.year` es el año en que arrancó la fila, pero la renovación
-- automática (`apply_subscription_payment`) y la reactivación manual
-- (`staff_set_membership_status`) extienden esa misma fila sin cambiarlo. Por
-- eso cada período cubierto cuenta en el año en que empieza, nunca antes de
-- `memberships.year`:
--   - cada ciclo pago (`membership_cycles`) es un período;
--   - si ningún ciclo cubre la vigencia de la fila (alta manual, cortesía), el
--     período es la vigencia misma.
-- Una fila devuelta acá significa que hubo cobertura. `eligible` dice si
-- todavía se puede pedir la remera.
--
-- Un período ya cumplido sigue contando aunque después:
--   - se reembolse o cancele una renovación posterior sobre la misma fila;
--   - se reactive a mano una fila sin ciclos y se pisen sus fechas.
create or replace function plu_private.membership_shirt_coverage(
  p_organization_id uuid,
  p_athlete_id uuid default null,
  p_only_live boolean default false
)
returns table (
  athlete_id uuid,
  season text,
  membership_id uuid,
  member_code text,
  eligible boolean,
  scheduled boolean,
  manual_from date,
  manual_until date
)
language sql
stable
set search_path = public
as $$
  with today as (
    select plu_private.argentina_today() as d
  ),
  covered as (
    select m.id, m.athlete_id, m.year, m.status, m.start_date, m.expiration_date, m.member_code,
      m.status in ('activa', 'vencida') as open_row
    from public.memberships m
    join public.athletes a on a.id = m.athlete_id
    where m.organization_id = p_organization_id
      and (p_athlete_id is null or m.athlete_id = p_athlete_id)
      and m.expiration_date is not null
      and char_length(m.year) between 1 and 20
      and a.status <> 'bloqueado'
      and (not p_only_live or (m.status = 'activa' and m.expiration_date >= (select d from today)))
  ),
  -- Una sola pasada con ventanas: unir dos CTE entre sí degeneraba en un
  -- recorrido cuadrático con miles de afiliados.
  joined as (
    select m.*, c.starts_at as cycle_start, c.ends_at as cycle_stop,
      c.status in ('active', 'expired') as paid,
      coalesce(m.start_date is null or c.ends_at > m.start_date, false) and c.id is not null as in_window,
      row_number() over (
        partition by m.id, c.status in ('active', 'expired')
        order by c.ends_at desc nulls last, c.starts_at desc
      ) as newest,
      max(c.starts_at) filter (where c.status <> 'pending') over (partition by m.id) as last_start
    from covered m
    left join public.membership_cycles c
      on c.membership_id = m.id
     and c.status in ('active', 'expired', 'cancelled', 'refunded')
     and (not m.open_row or (c.status in ('active', 'expired') and c.starts_at < m.expiration_date))
  ),
  periods as (
    -- El último ciclo llega hasta el vencimiento de la fila: quien figura
    -- vigente siempre tiene una temporada habilitada.
    select j.id, j.athlete_id, j.year, j.status, j.member_code,
      p.starts_at, p.ends_at, p.manual
    from joined j
    cross join today t
    cross join lateral (
      select j.cycle_start as starts_at,
        case when j.newest = 1 and j.in_window then j.expiration_date
          else least(j.cycle_stop, j.expiration_date) end as ends_at,
        false as manual
      where j.open_row and j.cycle_start is not null
      union all
      select j.start_date, j.expiration_date, true
      where j.open_row and j.newest = 1 and not j.in_window
      union all
      -- Fila cerrada: vale el ciclo cumplido antes de otro posterior.
      select j.cycle_start, j.cycle_stop, false
      where not j.open_row and j.paid
        and j.cycle_stop <= t.d and j.last_start >= j.cycle_stop
    ) p
    union all
    select m.id, m.athlete_id, k.season, 'vencida', m.member_code,
      null, k.manual_covered_until, false
    from public.membership_shirts k
    join public.memberships m on m.id = k.manual_membership_id and m.athlete_id = k.athlete_id
    join public.athletes a on a.id = k.athlete_id
    where not p_only_live
      and k.organization_id = p_organization_id
      and m.organization_id = p_organization_id
      and (p_athlete_id is null or k.athlete_id = p_athlete_id)
      and m.status in ('activa', 'vencida')
      and a.status <> 'bloqueado'
      and m.start_date >= k.manual_covered_until
      and not exists (
        select 1 from public.membership_cycles c
        where c.membership_id = m.id
          and c.status in ('cancelled', 'refunded')
          and c.ends_at > coalesce(k.manual_covered_from, k.manual_covered_until - 1)
          and c.starts_at < k.manual_covered_until
      )
  ),
  seasons as (
    select p.athlete_id, p.id, p.member_code, p.starts_at, p.ends_at, p.manual,
      case
        when p.year ~ '^[0-9]{4}$' and p.starts_at is not null
          then greatest(p.year, to_char(p.starts_at, 'YYYY'))
        else p.year
      end as season,
      (p.status = 'activa' and p.ends_at >= t.d) as eligible,
      coalesce(p.starts_at > t.d, false) as scheduled
    from periods p
    cross join today t
  )
  select distinct on (s.athlete_id, s.season)
    s.athlete_id, s.season, s.id, s.member_code, s.eligible, s.eligible and s.scheduled,
    case when s.manual then s.starts_at end,
    case when s.manual then s.ends_at end
  from seasons s
  order by s.athlete_id, s.season, s.eligible desc, s.scheduled asc, s.ends_at desc, s.id;
$$;

revoke all on function plu_private.membership_shirt_coverage(uuid, uuid, boolean)
  from public, anon, authenticated;

-- Serializa las escrituras de un atleta y frena cambios de estado de sus
-- afiliaciones mientras dura la operación. Siempre antes de tocar la remera.
create or replace function plu_private.lock_membership_shirt_athlete(p_athlete_id uuid)
returns void
language plpgsql
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('membership_shirts:' || p_athlete_id::text, 0));
  perform 1 from public.memberships m
  where m.athlete_id = p_athlete_id
  order by m.id
  for share;
end;
$$;

revoke all on function plu_private.lock_membership_shirt_athlete(uuid)
  from public, anon, authenticated;

-- Temporadas con derecho a remera de un atleta, con lo que ya eligió.
create or replace function public.athlete_get_membership_shirts(
  p_athlete_id uuid,
  p_organization_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'season', c.season,
    'scheduled', c.scheduled,
    'size', s.shirt_size,
    'deliveredAt', s.delivered_at
  ) order by c.season), '[]'::jsonb)
  from plu_private.membership_shirt_coverage(p_organization_id, p_athlete_id, true) c
  left join public.membership_shirts s
    on s.athlete_id = c.athlete_id and s.season = c.season
  where c.athlete_id = p_athlete_id and c.eligible;
$$;

-- Elige o cambia el talle. Una remera entregada ya no cambia de talle.
create or replace function public.set_membership_shirt_size(
  p_athlete_id uuid,
  p_season text,
  p_size text,
  p_actor_type text,
  p_actor text,
  p_organization_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_membership_id uuid;
  v_scheduled boolean;
  v_manual_from date;
  v_manual_until date;
  v_shirt public.membership_shirts;
  v_previous text;
begin
  if p_athlete_id is null or p_actor_type is null or p_actor_type not in ('athlete', 'staff')
     or nullif(btrim(coalesce(p_actor, '')), '') is null then
    raise exception 'Falta el actor de la operación.' using errcode = 'PLU01';
  end if;
  if p_size is null or p_size not in ('XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL') then
    raise exception 'Elegí un talle válido.' using errcode = 'PLU01';
  end if;

  perform plu_private.lock_membership_shirt_athlete(p_athlete_id);

  select c.membership_id, c.scheduled, c.manual_from, c.manual_until
  into v_membership_id, v_scheduled, v_manual_from, v_manual_until
  from plu_private.membership_shirt_coverage(p_organization_id, p_athlete_id, true) c
  where c.season = p_season and c.eligible;

  if not found then
    raise exception 'La remera sin cargo es para afiliaciones activas.' using errcode = 'PLU03';
  end if;

  select s.* into v_shirt
  from public.membership_shirts s
  where s.athlete_id = p_athlete_id and s.season = p_season
  for update;

  if found then
    if v_shirt.delivered_at is not null then
      raise exception 'Esta remera ya se entregó y el talle no se puede cambiar.' using errcode = 'PLU04';
    end if;
    v_previous := v_shirt.shirt_size;
    if v_shirt.manual_covered_until is distinct from v_manual_until
       or (v_manual_until is not null and v_shirt.manual_membership_id is distinct from v_membership_id) then
      update public.membership_shirts
      set manual_membership_id = case when v_manual_until is not null then v_membership_id end,
          manual_covered_from = v_manual_from,
          manual_covered_until = v_manual_until
      where id = v_shirt.id
      returning * into v_shirt;
    end if;
    if v_previous is distinct from p_size then
      update public.membership_shirts
      set shirt_size = p_size, updated_at = now()
      where id = v_shirt.id
      returning * into v_shirt;
    end if;
  else
    insert into public.membership_shirts (
      organization_id, athlete_id, season, shirt_size,
      manual_membership_id, manual_covered_from, manual_covered_until
    ) values (
      p_organization_id, p_athlete_id, p_season, p_size,
      case when v_manual_until is not null then v_membership_id end, v_manual_from, v_manual_until
    )
    returning * into v_shirt;
  end if;

  if v_previous is distinct from p_size then
    perform plu_private.record_domain_audit(
      'membership_shirt.size_set', 'membership', v_membership_id::text, p_actor_type, p_actor,
      jsonb_build_object('season', p_season, 'size', p_size, 'previousSize', v_previous),
      p_organization_id
    );
  end if;

  return jsonb_build_object(
    'id', v_shirt.id,
    'season', v_shirt.season,
    'scheduled', v_scheduled,
    'size', v_shirt.shirt_size,
    'deliveredAt', v_shirt.delivered_at
  );
end;
$$;

-- Marca o deshace la entrega. `p_size` es el talle que el staff tenía a la
-- vista: si el afiliado lo cambió en el medio, no se registra otra cosa.
-- Una remera pedida a tiempo se puede entregar aunque la afiliación haya
-- vencido después; cancelada o reembolsada, no.
create or replace function public.staff_set_membership_shirt_delivery(
  p_shirt_id uuid,
  p_delivered boolean,
  p_size text,
  p_actor text,
  p_organization_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_shirt public.membership_shirts;
  v_membership_id uuid;
begin
  if p_delivered is null or nullif(btrim(coalesce(p_actor, '')), '') is null then
    raise exception 'Faltan datos de la entrega.' using errcode = 'PLU01';
  end if;

  select s.* into v_shirt
  from public.membership_shirts s
  where s.id = p_shirt_id and s.organization_id = p_organization_id;
  if not found then
    raise exception 'No encontramos esa remera.' using errcode = 'PLU02';
  end if;

  -- Mismo orden de locks que `set_membership_shirt_size`.
  perform plu_private.lock_membership_shirt_athlete(v_shirt.athlete_id);

  select s.* into v_shirt from public.membership_shirts s where s.id = p_shirt_id for update;
  if not found then
    raise exception 'No encontramos esa remera.' using errcode = 'PLU02';
  end if;

  select c.membership_id into v_membership_id
  from plu_private.membership_shirt_coverage(p_organization_id, v_shirt.athlete_id) c
  where c.season = v_shirt.season;

  if p_delivered and v_shirt.delivered_at is null then
    if v_membership_id is null then
      raise exception 'La afiliación ya no da derecho a esta remera.' using errcode = 'PLU03';
    end if;
    if v_shirt.shirt_size is distinct from p_size then
      raise exception 'El talle cambió a %. Revisalo antes de entregar.', v_shirt.shirt_size
        using errcode = 'PLU05';
    end if;
  end if;

  if p_delivered <> (v_shirt.delivered_at is not null) then
    update public.membership_shirts
    set delivered_at = case when p_delivered then now() end,
        delivered_by = case when p_delivered then p_actor end,
        updated_at = now()
    where id = v_shirt.id
    returning * into v_shirt;

    perform plu_private.record_domain_audit(
      case when p_delivered then 'membership_shirt.delivered' else 'membership_shirt.delivery_undone' end,
      case when v_membership_id is null then 'athlete' else 'membership' end,
      coalesce(v_membership_id, v_shirt.athlete_id)::text,
      'staff', p_actor,
      jsonb_build_object('season', v_shirt.season, 'size', v_shirt.shirt_size),
      v_shirt.organization_id
    );
  end if;

  return jsonb_build_object(
    'id', v_shirt.id,
    'season', v_shirt.season,
    'size', v_shirt.shirt_size,
    'deliveredAt', v_shirt.delivered_at
  );
end;
$$;

-- Padrón de remeras de una temporada en una sola foto (sin el tope de 400 del
-- panel ni el de 1000 de PostgREST). Entran las temporadas con derecho, las
-- remeras pedidas cuya cobertura venció después y todo lo ya entregado.
-- Con `p_all_seasons` trae todas las temporadas juntas, porque las
-- afiliaciones de doce meses corridos hacen convivir dos casi todo el año.
-- Email y teléfono viajan solo para la exportación auditada.
create or replace function public.staff_list_membership_shirts(
  p_organization_id uuid,
  p_season text default null,
  p_include_contact boolean default false,
  p_limit integer default 20000,
  p_all_seasons boolean default false
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with params as (
    select least(greatest(coalesce(p_limit, 20000), 1), 20000) as max_rows,
      coalesce(p_all_seasons, false) as everything
  ),
  coverage as materialized (
    select * from plu_private.membership_shirt_coverage(p_organization_id)
  ),
  -- Dos ramas en vez de un FULL JOIN: el planificador subestima la función de
  -- cobertura y con miles de filas elegía un plan cuadrático.
  roster as materialized (
    select c.athlete_id, c.season, c.member_code, c.eligible, c.scheduled,
      s.id as shirt_id, s.shirt_size, s.delivered_at, s.delivered_by, s.created_at as requested_at
    from coverage c
    left join public.membership_shirts s
      on s.athlete_id = c.athlete_id and s.season = c.season
    where c.eligible or s.id is not null
    union all
    select s.athlete_id, s.season, null, false, false, s.id, s.shirt_size, s.delivered_at,
      s.delivered_by, s.created_at
    from public.membership_shirts s
    where s.organization_id = p_organization_id
      and s.delivered_at is not null
      and not exists (
        select 1 from coverage c where c.athlete_id = s.athlete_id and c.season = s.season
      )
  ),
  seasons as (
    select r.season, bool_or(r.eligible) as live from roster r group by r.season
  ),
  chosen as (
    -- Por defecto, la temporada vigente del año en curso. Las afiliaciones
    -- duran doce meses corridos y la anterior sigue viva casi todo el año.
    -- Si no hay, la vigente más reciente; si solo hay futuras, la próxima.
    select case when pr.everything then null else coalesce(
      nullif(btrim(coalesce(p_season, '')), ''),
      (
        select x.season
        from seasons x
        cross join (select to_char(plu_private.argentina_today(), 'YYYY') as y) n
        where x.live
        order by (x.season <= n.y) desc,
          case when x.season <= n.y then x.season end desc,
          x.season
        limit 1
      ),
      (select max(x.season) from seasons x)
    ) end as season, pr.everything
    from params pr
  ),
  visible as materialized (
    select r.*, a.full_name, a.document_id, a.gym, a.email, a.phone, a.city, a.province
    from roster r
    join chosen ch on ch.everything or ch.season = r.season
    join public.athletes a on a.id = r.athlete_id
  ),
  page as (
    -- Si hay que cortar, quedan afuera las temporadas más viejas.
    select * from visible
    order by season desc, lower(full_name), athlete_id
    limit (select max_rows from params)
  )
  select jsonb_build_object(
    'season', (select ch.season from chosen ch),
    'allSeasons', (select pr.everything from params pr),
    'seasons', coalesce((select jsonb_agg(x.season order by x.season desc) from seasons x), '[]'::jsonb),
    'rows', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'athleteId', p.athlete_id,
          'season', p.season,
          'fullName', p.full_name,
          'documentId', p.document_id,
          'gym', p.gym,
          'memberCode', p.member_code,
          'eligible', p.eligible,
          'scheduled', p.scheduled,
          'shirtId', p.shirt_id,
          'size', p.shirt_size,
          'deliveredAt', p.delivered_at
        ) || case when p_include_contact then jsonb_build_object(
          'email', p.email, 'phone', p.phone, 'city', p.city, 'province', p.province,
          'requestedAt', p.requested_at, 'deliveredBy', p.delivered_by
        ) else '{}'::jsonb end
        order by lower(p.full_name), p.athlete_id, p.season desc
      )
      from page p
    ), '[]'::jsonb),
    'total', (select count(*) from visible),
    'truncated', (select count(*) from visible) > (select max_rows from params),
    'generatedAt', now()
  );
$$;

-- A quién escribirle: afiliados con derecho que no eligieron talle. Un mail por
-- atleta y temporada, y nunca dos temporadas en el mismo mes. La clave tiene
-- que coincidir con `server/jobs/membershipShirtNoticeJob.js`.
create or replace function public.list_membership_shirt_reminders(
  p_organization_id uuid,
  p_limit integer default 10
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with missing as (
    select distinct on (c.athlete_id)
      c.athlete_id, c.season, a.full_name, lower(btrim(a.email)) as email
    from plu_private.membership_shirt_coverage(p_organization_id, null, true) c
    join public.athletes a on a.id = c.athlete_id
    where c.eligible
      and position('@' in coalesce(a.email, '')) > 1
      and not exists (
        select 1 from public.membership_shirts s
        where s.athlete_id = c.athlete_id and s.season = c.season
      )
      and not exists (
        select 1 from public.transactional_email_logs l
        where l.idempotency_key = 'email:membership-shirt:' || c.athlete_id || ':' || c.season
      )
      and not exists (
        select 1 from public.transactional_email_logs l
        where l.recipient_email = lower(btrim(a.email))
          and l.template_key = 'membership_shirt_size'
          and l.entity_id = c.athlete_id::text
          and l.created_at > now() - interval '30 days'
      )
    order by c.athlete_id, c.season
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'athleteId', m.athlete_id,
    'season', m.season,
    'fullName', m.full_name,
    'email', m.email
  )), '[]'::jsonb)
  from (
    select * from missing order by season, athlete_id
    limit least(greatest(coalesce(p_limit, 10), 1), 200)
  ) m;
$$;

revoke all on function public.list_membership_shirt_reminders(uuid, integer) from public, anon, authenticated;
revoke all on function public.athlete_get_membership_shirts(uuid, uuid) from public, anon, authenticated;
revoke all on function public.set_membership_shirt_size(uuid, text, text, text, text, uuid) from public, anon, authenticated;
revoke all on function public.staff_set_membership_shirt_delivery(uuid, boolean, text, text, uuid) from public, anon, authenticated;
revoke all on function public.staff_list_membership_shirts(uuid, text, boolean, integer, boolean) from public, anon, authenticated;

grant execute on function public.list_membership_shirt_reminders(uuid, integer) to service_role;
grant execute on function public.athlete_get_membership_shirts(uuid, uuid) to service_role;
grant execute on function public.set_membership_shirt_size(uuid, text, text, text, text, uuid) to service_role;
grant execute on function public.staff_set_membership_shirt_delivery(uuid, boolean, text, text, uuid) to service_role;
grant execute on function public.staff_list_membership_shirts(uuid, text, boolean, integer, boolean) to service_role;

notify pgrst, 'reload schema';
