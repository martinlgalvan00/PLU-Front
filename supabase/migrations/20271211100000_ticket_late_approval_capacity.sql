-- Pago aprobado tarde sobre una orden de entradas vencida — PLU ARG
--
-- Hasta acá, `apply_ticket_mercado_pago_payment` recalculaba el estado de la
-- orden con cada notificación y, si salía `aprobado`, pasaba todas sus
-- entradas a `pagada`. Incluso cuando el cron ya había vencido la reserva y
-- otro comprador había ocupado ese lugar: el pago tardío revivía entradas sin
-- mirar el cupo y el evento quedaba sobrevendido.
--
-- Ahora, si hay entradas `cancelada` que reactivar, se vuelve a validar el
-- cupo con el evento bloqueado. Es el mismo lock y el mismo criterio que
-- `create_ticket_order_v3` y `staff_reinstate_ticket_order`.
--
--   * Si alcanza: se honra el pago como antes.
--   * Si no: la orden sigue cerrada, las entradas siguen canceladas y la
--     orden queda con `needs_refund`. Es el mismo patrón que la tienda
--     (`shop_orders.needs_refund`). La devolución se hace desde Mercado Pago,
--     y el webhook `reembolsado` limpia la marca.
--
-- Mientras la marca esté puesta, un reenvío del webhook no reintenta la
-- reactivación. Así, un lugar que se libera más tarde no hace que esa orden
-- le gane la entrada a quien la está comprando en ese momento.

alter table public.ticket_orders
  add column if not exists needs_refund boolean not null default false,
  add column if not exists refund_flagged_at timestamptz;

comment on column public.ticket_orders.needs_refund is
  'Mercado Pago aprobó el pago cuando la reserva ya había vencido y no quedaba '
  'cupo: hay que devolverlo desde Mercado Pago. El webhook de reembolso la limpia.';

create or replace function public.apply_ticket_mercado_pago_payment(
  p_order_id uuid,
  p_external_payment_id text,
  p_status text,
  p_amount int,
  p_currency text,
  p_payer_email text default null,
  p_status_detail text default null,
  p_payload jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.ticket_orders;
  v_payment public.ticket_payments;
  v_existing_payment public.ticket_payments;
  v_order_status text;
  v_tickets jsonb;
  v_previous_status text;
  v_total int;
  v_type_counts jsonb;
  v_blocked boolean := false;
  v_newly_flagged boolean := false;
begin
  if p_status not in ('pendiente', 'aprobado', 'rechazado', 'cancelado', 'reembolsado') then
    raise exception 'Estado de pago no soportado.' using errcode = 'PLU10';
  end if;

  select * into v_order from public.ticket_orders where id = p_order_id for update;
  if not found then raise exception 'Orden no encontrada.' using errcode = 'PLU02'; end if;
  if v_order.provider <> 'mercado_pago' then
    raise exception 'La orden no pertenece a Mercado Pago.' using errcode = 'PLU10';
  end if;
  if p_amount <> v_order.amount or upper(p_currency) <> upper(v_order.currency) then
    raise exception 'Monto o moneda no coinciden con la orden.' using errcode = 'PLU11';
  end if;
  v_previous_status := v_order.status;

  select * into v_existing_payment
  from public.ticket_payments
  where external_payment_id = p_external_payment_id
  for update;
  if found and v_existing_payment.order_id <> p_order_id then
    raise exception 'El pago externo ya pertenece a otra orden.' using errcode = 'PLU13';
  end if;

  insert into public.ticket_payments (
    order_id, external_payment_id, status, amount, currency, payer_email,
    status_detail, raw_payload, confirmed_at
  ) values (
    p_order_id, p_external_payment_id, p_status, p_amount, upper(p_currency),
    p_payer_email, p_status_detail, p_payload,
    case when p_status = 'aprobado' then now() else null end
  )
  on conflict (external_payment_id) do update set
    status = case
      when public.ticket_payments.status in ('aprobado', 'reembolsado')
        and excluded.status not in ('aprobado', 'reembolsado')
      then public.ticket_payments.status
      else excluded.status
    end,
    payer_email = excluded.payer_email,
    status_detail = excluded.status_detail,
    raw_payload = excluded.raw_payload,
    confirmed_at = coalesce(public.ticket_payments.confirmed_at, excluded.confirmed_at),
    updated_at = now()
  returning * into v_payment;

  select case
    when bool_or(status = 'aprobado') then 'aprobado'
    when bool_or(status = 'pendiente') then 'pendiente'
    when bool_or(status = 'reembolsado') then 'reembolsado'
    when bool_or(status = 'rechazado') then 'rechazado'
    else 'cancelado'
  end into v_order_status
  from public.ticket_payments
  where order_id = p_order_id;

  -- Aprobación sobre entradas que ya no ocupan lugar (la reserva venció o se
  -- rechazó antes): el cupo puede haberse vendido mientras tanto.
  if v_order_status = 'aprobado' then
    if v_order.needs_refund then
      v_blocked := true;
    else
      select coalesce(sum(qty), 0)::int,
             coalesce(jsonb_object_agg(type_id, qty) filter (where type_id is not null), '{}'::jsonb)
        into v_total, v_type_counts
      from (
        select ticket_type_id::text as type_id, count(*) as qty
        from public.tickets
        where order_id = p_order_id and is_primary_credential and status = 'cancelada'
        group by ticket_type_id
      ) grouped;

      if v_total > 0 then
        perform 1 from public.events where id = v_order.event_id for update;
        begin
          perform plu_private.assert_ticket_capacity(v_order.event_id, v_total, v_type_counts);
        exception when sqlstate 'PLU04' then
          v_blocked := true;
          v_newly_flagged := true;
        end;
      end if;
    end if;
  end if;

  if v_blocked then
    -- El pago queda registrado como aprobado en `ticket_payments` (es lo que
    -- pasó en Mercado Pago), pero la orden no se reabre ni emite entradas.
    update public.ticket_orders
    set needs_refund = true,
        refund_flagged_at = coalesce(refund_flagged_at, now()),
        payer_email = coalesce(p_payer_email, payer_email),
        provider_payload = p_payload,
        updated_at = now()
    where id = p_order_id
    returning * into v_order;

    if v_newly_flagged then
      insert into public.domain_audit_logs(action, entity_type, entity_id, actor_type, actor_id, metadata)
      values (
        'ticket_order.late_payment_needs_refund', 'ticket_order', p_order_id::text,
        'system', 'mercado_pago',
        jsonb_build_object(
          'previousStatus', v_previous_status,
          'externalPaymentId', p_external_payment_id,
          'tickets', v_total
        )
      );
    end if;
  else
    update public.ticket_orders
    set status = v_order_status,
        payer_email = coalesce(p_payer_email, payer_email),
        provider_payload = p_payload,
        approved_at = case when v_order_status = 'aprobado' then coalesce(approved_at, now()) else approved_at end,
        rejected_at = case when v_order_status = 'rechazado' then now() else rejected_at end,
        rejected_by = case
          when v_order_status = 'rechazado' then 'mercado_pago'
          else rejected_by
        end,
        rejection_reason = case
          when v_order_status = 'rechazado' then coalesce(p_status_detail, rejection_reason)
          else rejection_reason
        end,
        -- Reembolsado = la devolución pendiente ya se hizo.
        needs_refund = case when v_order_status = 'reembolsado' then false else needs_refund end,
        updated_at = now()
    where id = p_order_id
    returning * into v_order;

    if v_order_status = 'aprobado' then
      update public.tickets set status = 'pagada', updated_at = now()
      where order_id = p_order_id and status <> 'pagada';
    elsif v_order_status in ('cancelado', 'reembolsado') then
      update public.tickets set status = 'cancelada', updated_at = now()
      where order_id = p_order_id and status <> 'cancelada';
    end if;
  end if;

  select coalesce(jsonb_agg(to_jsonb(t.*)), '[]'::jsonb)
  into v_tickets from public.tickets t where t.order_id = p_order_id;

  return jsonb_build_object(
    'order', to_jsonb(v_order),
    'payment', to_jsonb(v_payment),
    'tickets', v_tickets,
    'needsRefund', v_order.needs_refund
  );
end;
$$;

revoke all on function public.apply_ticket_mercado_pago_payment(uuid, text, text, int, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.apply_ticket_mercado_pago_payment(uuid, text, text, int, text, text, text, jsonb)
  to service_role;
