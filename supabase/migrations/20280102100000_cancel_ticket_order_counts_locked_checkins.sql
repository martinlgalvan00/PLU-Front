-- La cancelación cuenta los ingresos después de bloquear las entradas.
--
-- Auditoría del 06/12: staff_cancel_ticket_order contaba `check_ins` antes de
-- tocar las entradas. Un escaneo en curso (que ya tenía la fila de la entrada
-- bloqueada por lock_ticket_bundle) commiteaba después de ese conteo: la
-- entrada quedaba usada y cancelada, y el asiento `ticket_order.cancelled`
-- decía `checkedInTickets: 0`. Reproducido con dos sesiones en paralelo.
--
-- Ahora la función bloquea las entradas de la orden primero (orden por id,
-- el mismo que usa lock_ticket_bundle, para no cruzar locks con la puerta) y
-- recién después cuenta. Un escaneo en vuelo se espera y se cuenta; uno que
-- llega después ve la entrada cancelada y sale PLU05.
--
-- Mismo cuerpo que 20271124100000_ticket_order_lifecycle_and_guests.sql;
-- solo cambia el bloqueo previo al conteo.

create or replace function public.staff_cancel_ticket_order(
  p_order_id uuid,
  p_reason text default null,
  p_actor text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.ticket_orders;
  v_previous text;
  v_tickets jsonb;
  v_checked_in int;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  select * into v_order from public.ticket_orders where id = p_order_id for update;
  if not found then raise exception 'Orden no encontrada.' using errcode = 'PLU02'; end if;
  if v_order.provider <> 'manual' then
    raise exception 'Una orden de Mercado Pago se cancela reembolsándola desde Mercado Pago.'
      using errcode = 'PLU01';
  end if;
  if v_order.status = 'cancelado' then
    select coalesce(jsonb_agg(to_jsonb(t.*) order by t.created_at), '[]'::jsonb) into v_tickets
    from public.tickets t where t.order_id = p_order_id;
    return jsonb_build_object('order', to_jsonb(v_order), 'tickets', v_tickets, 'duplicate', true);
  end if;
  if v_order.status not in ('aprobado', 'pendiente', 'creado') then
    raise exception 'La orden ya está cerrada y no se puede cancelar.' using errcode = 'PLU03';
  end if;
  if v_order.status = 'aprobado' and v_reason is null then
    raise exception 'Indicá el motivo: el comprador lo recibe por mail.' using errcode = 'PLU01';
  end if;

  v_previous := v_order.status;

  -- Primero las entradas, después el conteo: un ingreso en vuelo termina
  -- antes de que se lo cuente, y uno nuevo ya no puede empezar.
  perform 1 from public.tickets where order_id = p_order_id order by id for update;

  select count(*) into v_checked_in
  from public.check_ins c join public.tickets t on t.id = c.ticket_id
  where t.order_id = p_order_id;

  update public.ticket_orders
  set status = 'cancelado',
      reservation_expires_at = null,
      cancelled_at = now(),
      cancelled_by = coalesce(p_actor, 'staff:desconocido'),
      cancellation_reason = v_reason,
      cancelled_from_status = v_previous,
      updated_at = now()
  where id = p_order_id returning * into v_order;

  update public.tickets set status = 'cancelada', updated_at = now()
  where order_id = p_order_id and status <> 'cancelada';

  select coalesce(jsonb_agg(to_jsonb(t.*) order by t.created_at), '[]'::jsonb) into v_tickets
  from public.tickets t where t.order_id = p_order_id;

  insert into public.domain_audit_logs(action, entity_type, entity_id, actor_type, actor_id, metadata)
  values (
    'ticket_order.cancelled', 'ticket_order', p_order_id::text, 'staff', p_actor,
    jsonb_build_object(
      'previousStatus', v_previous,
      'reason', v_reason,
      'manualPaymentChannel', v_order.manual_payment_channel,
      'checkedInTickets', v_checked_in
    )
  );

  return jsonb_build_object(
    'order', to_jsonb(v_order),
    'tickets', v_tickets,
    'previousStatus', v_previous,
    'checkedInTickets', v_checked_in,
    'duplicate', false
  );
end;
$$;

revoke all on function public.staff_cancel_ticket_order(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.staff_cancel_ticket_order(uuid, text, text) to service_role;

do $verification$
declare
  v_def text := pg_get_functiondef('public.staff_cancel_ticket_order(uuid, text, text)'::regprocedure);
begin
  if position('order by id for update' in v_def) = 0 then
    raise exception 'staff_cancel_ticket_order tiene que bloquear las entradas antes de contar ingresos.';
  end if;
  if position('order by id for update' in v_def) > position('into v_checked_in' in v_def) then
    raise exception 'El bloqueo de las entradas tiene que ir antes del conteo de ingresos.';
  end if;
  if has_function_privilege('anon', 'public.staff_cancel_ticket_order(uuid, text, text)', 'execute')
     or has_function_privilege('authenticated', 'public.staff_cancel_ticket_order(uuid, text, text)', 'execute') then
    raise exception 'staff_cancel_ticket_order no puede quedar abierta al navegador.';
  end if;
end
$verification$;
