-- Siembra para la prueba de carga de la puerta. SOLO para una base local.
--
-- Crea un evento de hoy, un tipo de entrada y :n entradas pagas, habilitadas
-- para la puerta durante el día (excepción de acceso, igual que el helper
-- markTicketReadyForCheckin de los tests de integración).
--
-- Uso: psql -v n=10000 -v slug=load-door -f seed-door-load.sql
\set ON_ERROR_STOP on

begin;

delete from public.check_ins where event_id in (select id from public.events where slug = :'slug');
delete from public.checkin_scan_events where event_id in (select id from public.events where slug = :'slug');
delete from public.tickets where event_id in (select id from public.events where slug = :'slug');
delete from public.ticket_orders where event_id in (select id from public.events where slug = :'slug');
delete from public.ticket_types where event_id in (select id from public.events where slug = :'slug');
delete from public.events where slug = :'slug';

insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, rules)
values (:'slug', 'Prueba de carga de puerta', 'Local', 'Local',
        now() - interval '2 hours', now() + interval '1 day', true, 'cupos_limitados',
        '{"ticketsEnabled": true}'::jsonb);

insert into public.ticket_types (event_id, name, price)
select id, 'General', 1000 from public.events where slug = :'slug';

insert into public.ticket_orders (event_id, amount, provider, status)
select id, 1000 * :n, 'manual', 'aprobado' from public.events where slug = :'slug';

insert into public.tickets (
  ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni, unit_price, status,
  valid_from, valid_until,
  access_override_enabled, access_override_valid_from, access_override_valid_until
)
select
  'LOAD-' || lpad(g::text, 6, '0'),
  o.id, e.id, tt.id,
  'Asistente ' || g, lpad((30000000 + g)::text, 8, '0'), 1000, 'pagada',
  now() - interval '1 hour', now() + interval '1 day',
  true, now() - interval '1 hour', now() + interval '1 day'
from public.events e
join public.ticket_types tt on tt.event_id = e.id
join public.ticket_orders o on o.event_id = e.id
cross join generate_series(1, :n) as g
where e.slug = :'slug';

commit;

analyze public.tickets;
analyze public.check_ins;

select count(*) as tickets_sembradas from public.tickets
where event_id = (select id from public.events where slug = :'slug');
