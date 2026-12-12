-- Pulso del equipo de Seguridad — PLU ARG
--
-- Cada 40 minutos, quien está operando la puerta (el puesto, el Administrador
-- de Seguridad, un Administrador) contesta una sola pregunta: "¿Está todo OK?".
-- Sí, y sigue. No, y cuenta qué pasa. La organización lo ve en vivo en la
-- pestaña Métricas: cuántos contestaron, cuántos dijeron que no, quién quedó
-- sin contestar y qué problemas siguen abiertos, para ir a resolverlos.
--
-- No es `checkin_incidents`: aquel parte es sobre una persona o un QR puntual
-- (duplicado, sin credencial). El pulso es el estado del puesto mismo -- la
-- cámara, la señal, la fila -- y la mayoría de las respuestas son "Sí", que
-- también cuentan: un puesto que dice OK cada 40 minutos es un puesto vivo.
--
-- Concurrencia: el `id` lo genera el teléfono antes de mandar. Si la red corta
-- y el envío se reintenta (o sale de la cola sin señal más tarde), el segundo
-- INSERT choca con la clave primaria y el servidor lo trata como ya recibido:
-- una respuesta nunca se cuenta dos veces.
--
-- Privacidad: ni DNI ni QR. Quién contestó sale de la sesión en el servidor,
-- nunca del cuerpo del request.

create table if not exists public.event_staff_pulses (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete restrict
    default '00000000-0000-4000-8000-000000000001'::uuid,
  event_id uuid not null references public.events(id) on delete cascade,
  account_id text not null check (char_length(account_id) between 1 and 120),
  account_label text not null check (char_length(account_label) between 1 and 200),
  role text check (role is null or char_length(role) <= 60),
  gate text check (gate is null or char_length(gate) <= 80),
  ok boolean not null,
  note text check (note is null or char_length(note) <= 500),
  topics text[] not null default '{}'::text[] check (cardinality(topics) <= 6),
  pending_offline integer check (pending_offline is null or pending_offline between 0 and 100000),
  online boolean,
  app_release text check (app_release is null or char_length(app_release) <= 60),
  device_id text check (device_id is null or char_length(device_id) <= 120),
  answered_at timestamptz not null default now(),
  received_at timestamptz not null default now(),
  status text not null check (status in ('ok', 'open', 'resolved')),
  resolved_by text check (resolved_by is null or char_length(resolved_by) <= 200),
  resolved_at timestamptz,
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 300),
  -- "No" siempre viene con la explicación: sin ella no hay a quién llamar ni qué arreglar.
  constraint event_staff_pulses_issue_explained check (ok or char_length(coalesce(note, '')) >= 3),
  constraint event_staff_pulses_status_matches check (
    (ok and status = 'ok') or (not ok and status in ('open', 'resolved'))
  ),
  constraint event_staff_pulses_resolution_consistent check (
    (status <> 'resolved' and resolved_at is null and resolved_by is null)
    or (status = 'resolved' and resolved_at is not null and resolved_by is not null)
  )
);

comment on table public.event_staff_pulses is
  'Pulso del equipo de puerta: "¿Está todo OK?" cada 40 min. Lo contesta el staff, lo ve y cierra la organización.';
comment on column public.event_staff_pulses.id is
  'Lo genera el dispositivo: un reintento choca con la PK y no duplica la respuesta.';
comment on column public.event_staff_pulses.answered_at is
  'Cuándo se contestó en el teléfono (acotado por el servidor); received_at es cuándo llegó.';

create index if not exists event_staff_pulses_event_answered_idx
  on public.event_staff_pulses(event_id, answered_at desc);
create index if not exists event_staff_pulses_event_open_idx
  on public.event_staff_pulses(event_id, answered_at desc)
  where status = 'open';

alter table public.event_staff_pulses enable row level security;

revoke all on public.event_staff_pulses from public, anon, authenticated;
revoke all on public.event_staff_pulses from service_role;
grant select, insert on public.event_staff_pulses to service_role;
-- Cerrar un problema sólo toca estas columnas: lo que contestó la persona es evidencia.
grant update (status, resolved_by, resolved_at, resolution_note)
  on public.event_staff_pulses to service_role;

-- Aviso en vivo: el tablero relee al toque cuando alguien contesta o se cierra
-- un problema. Mismo tópico que la puerta (`event-checkin:<slug>`), evento
-- propio: los puestos no lo escuchan y no releen nada por esto.
create or replace function plu_private.staff_pulse_live_notice()
returns trigger
security definer
set search_path = public
language plpgsql
as $$
begin
  perform plu_private.send_event_notice(
    (select array_agg(distinct c.event_id) from changed c),
    'event-checkin:',
    'pulse-changed'
  );
  return null;
end;
$$;

revoke all on function plu_private.staff_pulse_live_notice() from public, anon, authenticated;

drop trigger if exists event_staff_pulses_live_insert on public.event_staff_pulses;
create trigger event_staff_pulses_live_insert
after insert on public.event_staff_pulses
referencing new table as changed
for each statement execute function plu_private.staff_pulse_live_notice();

drop trigger if exists event_staff_pulses_live_update on public.event_staff_pulses;
create trigger event_staff_pulses_live_update
after update on public.event_staff_pulses
referencing new table as changed
for each statement execute function plu_private.staff_pulse_live_notice();

do $verification$
begin
  if to_regclass('public.event_staff_pulses') is null then
    raise exception 'Falta la tabla event_staff_pulses.';
  end if;
  if has_table_privilege('authenticated', 'public.event_staff_pulses', 'select') then
    raise exception 'event_staff_pulses no debe ser legible por authenticated.';
  end if;
  if has_table_privilege('service_role', 'public.event_staff_pulses', 'delete') then
    raise exception 'event_staff_pulses es un registro: no se borra.';
  end if;
  if to_regprocedure('plu_private.send_event_notice(uuid[], text, text)') is null then
    raise exception 'Falta plu_private.send_event_notice (20271209100000).';
  end if;
end
$verification$;
