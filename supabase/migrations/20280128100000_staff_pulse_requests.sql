-- Pedir el pulso ahora + telemetría del teléfono — PLU ARG
--
-- 1. "Pedir chequeo ahora": quien mira Métricas le manda la pregunta
--    "¿Está todo OK?" a todo el equipo de puerta en ese momento, sin esperar
--    los 40 minutos (algo raro en la fila, un corte de luz, el arranque de una
--    tanda). Cada pedido queda guardado: el tablero dice cuántos contestaron
--    desde el último pedido y quién falta.
--
-- 2. Cada respuesta suma, sin que la persona haga nada, cuántos errores tuvo
--    la app en ese teléfono desde la respuesta anterior y a qué pedido
--    contesta. Solo números: el detalle de cada error ya va a los logs
--    (`client.error`) sin datos personales.
--
-- El aviso del pedido sale por un tópico propio (`event-pulse:<slug>`, evento
-- `pulse-request`): el teléfono lo escucha aparte y relee el último pedido; el
-- canal de la lista de la puerta (`event-checkin:`) no se toca ni se relee.
-- El tablero recibe `pulse-changed` en `event-checkin:` como con las respuestas.

alter table public.event_staff_pulses
  add column if not exists client_errors integer
    check (client_errors is null or client_errors between 0 and 100000),
  add column if not exists request_id uuid;

comment on column public.event_staff_pulses.client_errors is
  'Errores de la app en ese teléfono desde la respuesta anterior (solo la cuenta).';
comment on column public.event_staff_pulses.request_id is
  'Pedido de chequeo al que contesta (event_staff_pulse_requests.id), o null si fue el de cada 40 min.';

create table if not exists public.event_staff_pulse_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict
    default '00000000-0000-4000-8000-000000000001'::uuid,
  event_id uuid not null references public.events(id) on delete cascade,
  requested_by text not null check (char_length(requested_by) between 1 and 200),
  note text check (note is null or char_length(note) <= 200),
  requested_at timestamptz not null default now()
);

comment on table public.event_staff_pulse_requests is
  'Pedidos de "¿Está todo OK?" a todo el equipo de puerta, hechos desde Métricas.';

create index if not exists event_staff_pulse_requests_event_idx
  on public.event_staff_pulse_requests(event_id, requested_at desc);

alter table public.event_staff_pulse_requests enable row level security;
revoke all on public.event_staff_pulse_requests from public, anon, authenticated;
revoke all on public.event_staff_pulse_requests from service_role;
grant select, insert on public.event_staff_pulse_requests to service_role;

create or replace function plu_private.staff_pulse_request_notice()
returns trigger
security definer
set search_path = public
language plpgsql
as $$
declare
  v_events uuid[] := (select array_agg(distinct c.event_id) from changed c);
begin
  -- A la puerta: abrí la pregunta. Al tablero: hay un pedido nuevo.
  perform plu_private.send_event_notice(v_events, 'event-pulse:', 'pulse-request');
  perform plu_private.send_event_notice(v_events, 'event-checkin:', 'pulse-changed');
  return null;
end;
$$;

revoke all on function plu_private.staff_pulse_request_notice() from public, anon, authenticated;

drop trigger if exists event_staff_pulse_requests_live on public.event_staff_pulse_requests;
create trigger event_staff_pulse_requests_live
after insert on public.event_staff_pulse_requests
referencing new table as changed
for each statement execute function plu_private.staff_pulse_request_notice();

do $verification$
begin
  if to_regclass('public.event_staff_pulse_requests') is null then
    raise exception 'Falta la tabla event_staff_pulse_requests.';
  end if;
  if has_table_privilege('authenticated', 'public.event_staff_pulse_requests', 'select') then
    raise exception 'event_staff_pulse_requests no debe ser legible por authenticated.';
  end if;
  if has_table_privilege('service_role', 'public.event_staff_pulse_requests', 'delete')
    or has_table_privilege('service_role', 'public.event_staff_pulse_requests', 'update') then
    raise exception 'Un pedido de chequeo es un registro: no se edita ni se borra.';
  end if;
  if has_column_privilege('service_role', 'public.event_staff_pulses', 'client_errors', 'update') then
    raise exception 'La telemetría de una respuesta no se reescribe.';
  end if;
end
$verification$;
