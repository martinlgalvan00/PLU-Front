-- Todas las entradas de un evento se habilitan juntas: la anticipación
-- (`events.ticket_reveal_lead_minutes`, 24 h por defecto) se cuenta desde el
-- 00:00 (Argentina) del PRIMER día del evento, o desde la vigencia del pase si
-- es anterior. Antes se contaba desde la vigencia de cada pase: en un evento
-- de sábado y domingo, las del domingo recién se veían el sábado.
--
-- Sólo cambia qué órdenes ya tienen el mail del QR pendiente; el sitio lo
-- decide con `src/lib/ticketReveal.js` (`ticketRevealState`), que hace la
-- misma cuenta. La puerta no cambia: cada pase entra sólo en su vigencia.

create or replace function public.list_ticket_orders_pending_reveal(p_limit integer default 40)
returns table (id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select o.id
  from public.ticket_orders o
  join public.events e on e.id = o.event_id
  where o.status = 'aprobado'
    and o.pass_revealed_at is null
    and exists (
      select 1
      from public.tickets t
      where t.order_id = o.id
        and t.status <> 'cancelada'
        and (
          t.valid_from is null
          or now() >= least(
            t.valid_from,
            coalesce(
              (date_trunc('day', e.starts_at at time zone 'America/Argentina/Buenos_Aires')
                at time zone 'America/Argentina/Buenos_Aires'),
              t.valid_from
            )
          ) - make_interval(mins => e.ticket_reveal_lead_minutes)
        )
    )
  order by o.created_at
  limit greatest(coalesce(p_limit, 40), 1);
$$;

revoke all on function public.list_ticket_orders_pending_reveal(integer)
from public, anon, authenticated;

grant execute on function public.list_ticket_orders_pending_reveal(integer)
to service_role;
