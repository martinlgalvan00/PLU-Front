-- Prueba de carga de la puerta (SOLO base local; nunca la hosteada).
--
-- Crea una orden con N entradas pagas y vigentes para un tipo de entrada
-- sembrado, y `loadtest_scan(n)`: lo mismo que hace el servidor al escanear
-- (RPC de ingreso + fila en checkin_scan_events con su veredicto).
-- Uso: ver scripts/loadtest/README.md.

\set tickets 1000

-- Corre solo si el runner lo confirma: se ejecuta con `docker exec` contra
-- el contenedor local, nunca con una URL de la hosteada.
\if :{?local_only}
\else
  \echo 'Falta -v local_only=1: esta prueba solo corre contra el Postgres local.'
  \quit
\endif

create table if not exists public.loadtest_tokens (n integer primary key, qr_token uuid not null);
truncate public.loadtest_tokens;

-- Cada corrida usa su propio prefijo: las entradas de corridas anteriores
-- quedan (sus ingresos ya están en el libro, que no se borra).
select count(*) as run from public.ticket_orders where reference like 'LOADTEST-%' \gset

with type as (
  select tt.id, tt.event_id from public.ticket_types tt
  join public.events e on e.id = tt.event_id
  order by tt.created_at limit 1
), ord as (
  insert into public.ticket_orders (event_id, amount, reference, buyer_name, status)
  select event_id, 0, 'LOADTEST-' || :run, 'Prueba de carga', 'aprobado' from type
  returning id, event_id
), made as (
  insert into public.tickets (
    ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni, unit_price,
    valid_from, valid_until, gate_code, status,
    access_override_enabled, access_override_valid_from, access_override_valid_until
  )
  select 'LT' || :run || '-' || g, ord.id, ord.event_id, type.id, 'Asistente ' || g, '00000000', 0,
    now() - interval '1 hour', now() + interval '1 day',
    -- Código de puerta válido y único: "Q?Z-" con la corrida en el medio y g
    -- en base 31, todo con el alfabeto de la puerta (sin L, I, O, 0 ni 1).
    'Q' || substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', :run % 31 + 1, 1) || 'Z-'
      || substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', (g / 961) % 31 + 1, 1)
      || substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', (g / 31) % 31 + 1, 1)
      || substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', g % 31 + 1, 1),
    'pagada',
    true, now() - interval '1 hour', now() + interval '1 day'
  from ord, type, generate_series(1, :tickets) g
  returning ticket_code, qr_token
)
insert into public.loadtest_tokens (n, qr_token)
select split_part(ticket_code, '-', 2)::int, qr_token from made;

create or replace function public.loadtest_scan(p_n integer, p_gate text default 'Puerta A')
returns text
language plpgsql
as $$
declare
  v_token uuid;
  v_ticket uuid;
  v_event uuid;
  v_outcome text := 'checked_in';
begin
  select qr_token into v_token from public.loadtest_tokens where n = p_n;
  select id, event_id into v_ticket, v_event from public.tickets where qr_token = v_token;
  begin
    perform public.staff_check_in_ticket(v_token, p_gate, 'loadtest', null);
  exception when sqlstate 'PLU06' then
    v_outcome := 'already_used';
  end;
  insert into public.checkin_scan_events (event_id, ticket_id, outcome, kind, evidence, gate, actor_label, device_id)
  values (v_event, v_ticket, v_outcome, 'ticket', 'server', p_gate, 'loadtest', 'pgbench');
  return v_outcome;
end;
$$;

select count(*) as tickets_listos from public.loadtest_tokens;
