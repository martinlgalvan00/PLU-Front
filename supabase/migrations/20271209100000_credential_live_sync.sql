-- Credenciales en vivo — PLU ARG
--
-- Hasta acá la cuenta del atleta se enteraba de los cambios por sondeo (cada
-- 60 s) y, peor, la huella del snapshot (`ETag`) no miraba todo lo que el
-- snapshot muestra: el ingreso por puerta, el evento y la tanda quedaban
-- afuera. Aunque el navegador releyera, el servidor contestaba 304 y la
-- credencial seguía diciendo "sin ingresar" o la hora vieja de la tanda.
--
-- Esta migración agrega:
--
--   1. `athletes.live_sync_key`: clave aleatoria propia de cada atleta. Sólo
--      la recibe el dueño en su snapshot (to_jsonb del registro). Es el nombre
--      de su tópico: `account-sync:<clave>`. No es el token del QR ni el id.
--   2. `account-changed` en ese tópico cuando cambia algo de su cuenta:
--      afiliación, inscripción, orden, cobro, observación, ingreso por puerta,
--      su tanda o el día del evento.
--   3. `registrations-changed` en `event-checkin:<slug>` cuando cambia una
--      inscripción, la grilla o el QR de un inscripto: la lista offline de la
--      puerta se baja de nuevo en segundos y no a los 30 s.
--   4. `schedule-changed` en `event-schedule:<slug>` para la grilla pública.
--   5. `get_athlete_snapshot_revision`: la huella completa en una sola
--      consulta (antes eran cuatro idas y vueltas desde Express).
--
-- Mismo contrato que el resto de los avisos (20270106100000, 20271124110000):
-- el mensaje no lleva datos de la persona; cada navegador relee por la API con
-- su sesión. Un aviso por sentencia y por destinatario. Si Realtime falla, el
-- cambio se guarda igual y el sondeo lo cubre.

-- ---------------------------------------------------------------------------
-- 1. Clave del aviso propio
-- ---------------------------------------------------------------------------
-- En dos pasos, como `credential_token` (20260806140000): el backfill queda
-- explícito. Va antes de los triggers, así no dispara avisos.

alter table public.athletes
  add column if not exists live_sync_key uuid;

update public.athletes
set live_sync_key = gen_random_uuid()
where live_sync_key is null;

alter table public.athletes
  alter column live_sync_key set default gen_random_uuid(),
  alter column live_sync_key set not null;

comment on column public.athletes.live_sync_key is
  'Nombre del tópico Realtime account-sync:<clave>. Sólo lo recibe el dueño; el aviso no lleva datos.';

-- ---------------------------------------------------------------------------
-- 2. Envíos
-- ---------------------------------------------------------------------------

create or replace function plu_private.send_account_sync(p_athlete_ids uuid[])
returns void
security definer
set search_path = public, realtime
language plpgsql
as $$
declare
  v_key uuid;
begin
  if p_athlete_ids is null or cardinality(p_athlete_ids) = 0 then
    return;
  end if;
  for v_key in
    select distinct a.live_sync_key
    from public.athletes a
    where a.id = any (p_athlete_ids)
  loop
    perform realtime.send(
      jsonb_build_object('scope', 'account'),
      'account-changed',
      'account-sync:' || v_key::text,
      false
    );
  end loop;
exception when others then
  -- Un fallo del aviso nunca puede impedir el cambio que lo origina.
  null;
end;
$$;

-- `event-checkin:<slug>` lleva sólo el slug: la puerta descarta cualquier otro
-- campo (src/services/checkinRealtime.js).
create or replace function plu_private.send_event_notice(
  p_event_ids uuid[],
  p_topic_prefix text,
  p_event text
)
returns void
security definer
set search_path = public, realtime
language plpgsql
as $$
declare
  v_slug text;
begin
  if p_event_ids is null or cardinality(p_event_ids) = 0 then
    return;
  end if;
  for v_slug in
    select distinct e.slug
    from public.events e
    where e.id = any (p_event_ids)
      and e.slug is not null
  loop
    perform realtime.send(
      jsonb_build_object('eventSlug', v_slug),
      p_event,
      p_topic_prefix || v_slug,
      false
    );
  end loop;
exception when others then
  null;
end;
$$;

revoke all on function plu_private.send_account_sync(uuid[]) from public, anon, authenticated;
revoke all on function plu_private.send_event_notice(uuid[], text, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Funciones de trigger (nivel sentencia, tabla de transición `changed`)
-- ---------------------------------------------------------------------------
-- En un UPDATE `changed` es la tabla nueva: cambiar el atleta o el evento de
-- una fila es rarísimo y el sondeo lo cubre igual.

-- Tablas con `athlete_id`: afiliaciones, órdenes, observaciones.
create or replace function plu_private.account_sync_by_athlete()
returns trigger
security definer
set search_path = public
language plpgsql
as $$
begin
  perform plu_private.send_account_sync(
    (select array_agg(distinct c.athlete_id) from changed c)
  );
  return null;
end;
$$;

-- Inscripciones: la cuenta del atleta y la lista de la puerta.
create or replace function plu_private.registrations_live_notice()
returns trigger
security definer
set search_path = public
language plpgsql
as $$
begin
  perform plu_private.send_account_sync(
    (select array_agg(distinct c.athlete_id) from changed c)
  );
  perform plu_private.send_event_notice(
    (select array_agg(distinct c.event_id) from changed c),
    'event-checkin:',
    'registrations-changed'
  );
  return null;
end;
$$;

-- Intentos de cobro: el atleta sale de la orden.
create or replace function plu_private.account_sync_from_payments()
returns trigger
security definer
set search_path = public
language plpgsql
as $$
begin
  perform plu_private.send_account_sync(
    (
      select array_agg(distinct o.athlete_id)
      from changed c
      join public.athlete_payment_orders o on o.id = c.order_id
    )
  );
  return null;
end;
$$;

-- Ingreso por puerta: la credencial pasa a "ingresó hoy". El aviso entre
-- puertas ya existe (check_ins_realtime, por fila).
create or replace function plu_private.account_sync_from_check_ins()
returns trigger
security definer
set search_path = public
language plpgsql
as $$
begin
  perform plu_private.send_account_sync(
    (
      select array_agg(distinct r.athlete_id)
      from changed c
      join public.event_registrations r on r.id = c.registration_id
    )
  );
  return null;
end;
$$;

-- Perfil del atleta. Si rotó el QR, la puerta tiene que soltar el viejo: aviso
-- a cada evento donde está inscripto y que no terminó hace más de un día.
create or replace function plu_private.athletes_live_notice()
returns trigger
security definer
set search_path = public
language plpgsql
as $$
begin
  perform plu_private.send_account_sync(
    (select array_agg(c.id) from changed c)
  );
  perform plu_private.send_event_notice(
    (
      select array_agg(distinct r.event_id)
      from changed c
      join before_rows b on b.id = c.id
      join public.event_registrations r on r.athlete_id = c.id
      join public.events e on e.id = r.event_id
      where c.credential_token is distinct from b.credential_token
        and e.ends_at >= now() - interval '1 day'
    ),
    'event-checkin:',
    'registrations-changed'
  );
  return null;
end;
$$;

-- Tandas: grilla pública, puerta (la entrada en calor depende del día) y los
-- atletas asignados a esas tandas.
create or replace function plu_private.sessions_live_notice()
returns trigger
security definer
set search_path = public
language plpgsql
as $$
declare
  v_events uuid[] := (select array_agg(distinct c.event_id) from changed c);
begin
  perform plu_private.send_event_notice(v_events, 'event-schedule:', 'schedule-changed');
  perform plu_private.send_event_notice(v_events, 'event-checkin:', 'registrations-changed');
  perform plu_private.send_account_sync(
    (
      select array_agg(distinct r.athlete_id)
      from public.event_registrations r
      where r.event_session_id in (select c.id from changed c)
    )
  );
  return null;
end;
$$;

-- Días del evento: lo mismo, para todos los inscriptos del evento.
create or replace function plu_private.event_days_live_notice()
returns trigger
security definer
set search_path = public
language plpgsql
as $$
declare
  v_events uuid[] := (select array_agg(distinct c.event_id) from changed c);
begin
  perform plu_private.send_event_notice(v_events, 'event-schedule:', 'schedule-changed');
  perform plu_private.send_event_notice(v_events, 'event-checkin:', 'registrations-changed');
  perform plu_private.send_account_sync(
    (
      select array_agg(distinct r.athlete_id)
      from public.event_registrations r
      where r.event_id = any (v_events)
    )
  );
  return null;
end;
$$;

-- Tablados: sólo la grilla pública.
create or replace function plu_private.platforms_live_notice()
returns trigger
security definer
set search_path = public
language plpgsql
as $$
begin
  perform plu_private.send_event_notice(
    (select array_agg(distinct c.event_id) from changed c),
    'event-schedule:',
    'schedule-changed'
  );
  return null;
end;
$$;

revoke all on function plu_private.account_sync_by_athlete() from public, anon, authenticated;
revoke all on function plu_private.registrations_live_notice() from public, anon, authenticated;
revoke all on function plu_private.account_sync_from_payments() from public, anon, authenticated;
revoke all on function plu_private.account_sync_from_check_ins() from public, anon, authenticated;
revoke all on function plu_private.athletes_live_notice() from public, anon, authenticated;
revoke all on function plu_private.sessions_live_notice() from public, anon, authenticated;
revoke all on function plu_private.event_days_live_notice() from public, anon, authenticated;
revoke all on function plu_private.platforms_live_notice() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Triggers
-- ---------------------------------------------------------------------------
-- Postgres no admite tablas de transición en un trigger con varios eventos:
-- uno por evento. INSERT y UPDATE miran la tabla nueva; DELETE, la vieja.

do $triggers$
declare
  v_spec record;
  v_op text;
begin
  for v_spec in
    select *
    from (values
      ('memberships', 'account_sync_by_athlete', 'memberships_live'),
      ('athlete_payment_orders', 'account_sync_by_athlete', 'athlete_payment_orders_live'),
      ('athlete_profile_notices', 'account_sync_by_athlete', 'athlete_profile_notices_live'),
      ('event_registrations', 'registrations_live_notice', 'event_registrations_live'),
      ('athlete_payments', 'account_sync_from_payments', 'athlete_payments_live'),
      ('check_ins', 'account_sync_from_check_ins', 'check_ins_account_live'),
      ('event_sessions', 'sessions_live_notice', 'event_sessions_live'),
      ('event_days', 'event_days_live_notice', 'event_days_live'),
      ('event_platforms', 'platforms_live_notice', 'event_platforms_live')
    ) as spec (table_name, function_name, trigger_prefix)
  loop
    foreach v_op in array array['insert', 'update', 'delete'] loop
      execute format(
        'drop trigger if exists %I on public.%I',
        v_spec.trigger_prefix || '_' || v_op,
        v_spec.table_name
      );
      execute format(
        'create trigger %I after %s on public.%I referencing %s table as changed '
          || 'for each statement execute function plu_private.%I()',
        v_spec.trigger_prefix || '_' || v_op,
        v_op,
        v_spec.table_name,
        case when v_op = 'delete' then 'old' else 'new' end,
        v_spec.function_name
      );
    end loop;
  end loop;
end;
$triggers$;

drop trigger if exists athletes_live_update on public.athletes;
create trigger athletes_live_update
after update on public.athletes
referencing old table as before_rows new table as changed
for each statement execute function plu_private.athletes_live_notice();

-- ---------------------------------------------------------------------------
-- 5. Políticas de lectura de los tópicos nuevos
-- ---------------------------------------------------------------------------
-- `event-checkin:%` ya tiene la suya (20270106100000). Los mensajes no llevan
-- datos de nadie; `account-sync:` además exige conocer una clave aleatoria
-- que sólo recibe el dueño.

drop policy if exists account_sync_broadcast_read on realtime.messages;
create policy account_sync_broadcast_read
on realtime.messages
for select
to anon, authenticated
using (realtime.topic() like 'account-sync:%');

drop policy if exists event_schedule_broadcast_read on realtime.messages;
create policy event_schedule_broadcast_read
on realtime.messages
for select
to anon, authenticated
using (realtime.topic() like 'event-schedule:%');

-- ---------------------------------------------------------------------------
-- 6. Huella del snapshot del atleta
-- ---------------------------------------------------------------------------
-- Cubre todo lo que devuelve get_athlete_snapshot (20271116120000): el perfil,
-- afiliaciones, inscripciones con su evento, tanda, días e ingreso de hoy,
-- órdenes con sus cobros, y las observaciones que suma Express. El día de
-- Argentina entra porque el ingreso que muestra el snapshot es el de hoy.
-- Devuelve null si el atleta no existe en la organización.

create or replace function public.get_athlete_snapshot_revision(
  p_athlete_id uuid,
  p_organization_id uuid
)
returns text
language sql
stable
security definer
set search_path = public
as $$
  with athlete as (
    select a.id, a.updated_at, a.photo_path
    from public.athletes a
    where a.id = p_athlete_id
      and a.organization_id = p_organization_id
  ),
  regs as (
    select r.id, r.event_id, r.updated_at
    from public.event_registrations r
    where r.athlete_id = p_athlete_id
  ),
  orders as (
    select o.id, o.updated_at
    from public.athlete_payment_orders o
    where o.athlete_id = p_athlete_id
  )
  select concat_ws(
    '|',
    athlete.updated_at,
    coalesce(athlete.photo_path, ''),
    (
      select count(*) || ':' || coalesce(max(m.updated_at)::text, '0')
      from public.memberships m
      where m.athlete_id = p_athlete_id
    ),
    (select count(*) || ':' || coalesce(max(regs.updated_at)::text, '0') from regs),
    (select count(*) || ':' || coalesce(max(orders.updated_at)::text, '0') from orders),
    (
      select count(*) || ':' || coalesce(max(p.updated_at)::text, '0')
      from public.athlete_payments p
      where p.order_id in (select orders.id from orders)
    ),
    (
      select count(*) || ':' || coalesce(max(n.updated_at)::text, '0')
      from public.athlete_profile_notices n
      where n.athlete_id = p_athlete_id
    ),
    (
      select count(*) || ':' || coalesce(max(c.scanned_at)::text, '0')
      from public.check_ins c
      where c.registration_id in (select regs.id from regs)
    ),
    (
      select coalesce(max(e.updated_at)::text, '0')
      from public.events e
      where e.id in (select regs.event_id from regs)
    ),
    (
      select count(*) || ':' || coalesce(max(s.updated_at)::text, '0')
      from public.event_sessions s
      where s.event_id in (select regs.event_id from regs)
    ),
    (
      -- event_days no tiene updated_at: se resume su contenido.
      select md5(coalesce(string_agg(
        d.id::text || '/' || d.day_index || '/' || coalesce(d.date::text, '') || '/' || d.label,
        ',' order by d.id
      ), ''))
      from public.event_days d
      where d.event_id in (select regs.event_id from regs)
    ),
    plu_private.competitor_access_window_key(clock_timestamp())
  )
  from athlete;
$$;

revoke all on function public.get_athlete_snapshot_revision(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.get_athlete_snapshot_revision(uuid, uuid) to service_role;

do $verification$
begin
  if (
    select count(*) from pg_trigger
    where not tgisinternal
      and tgname like any (array[
        'memberships_live_%', 'athlete_payment_orders_live_%', 'athlete_profile_notices_live_%',
        'event_registrations_live_%', 'athlete_payments_live_%', 'check_ins_account_live_%',
        'event_sessions_live_%', 'event_days_live_%', 'event_platforms_live_%',
        'athletes_live_update'
      ])
  ) <> 28 then
    raise exception 'Faltan triggers de avisos en vivo.';
  end if;
end;
$verification$;
