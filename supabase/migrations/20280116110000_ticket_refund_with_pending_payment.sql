-- Un reembolso con otro pago en curso deja de abrir la puerta.
--
-- `apply_ticket_mercado_pago_payment` calcula el estado de la orden a partir
-- de todos sus pagos: si el aprobado se reembolsa y queda otro `pendiente`
-- (un cupón de efectivo sin pagar, un pago en revisión), la orden pasa a
-- `pendiente`. Las entradas sólo se tocaban con la orden en `aprobado`,
-- `cancelado` o `reembolsado`, así que quedaban `pagada`: el comprador
-- recuperaba la plata y el QR seguía entrando. El vencimiento de reservas
-- tampoco las limpiaba (saltea órdenes con un pago pendiente).
--
-- Cuerpo vigente de 20271211100000 con una sola rama nueva al final: cuando
-- el pedido en curso es el reembolso y la orden queda `pendiente`, las
-- entradas `pagada` vuelven a `pendiente_pago`. No cambia la firma, los
-- permisos ni el resto de las transiciones.
--
-- Auditoría independiente de la puerta, 09/12/2026 (hallazgo A-03).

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
    elsif v_order_status = 'pendiente' and p_status = 'reembolsado' then
      -- Se reembolsó el pago que había acreditado la orden y queda otro en
      -- curso: la orden ya no está paga. Las entradas vuelven a esperar el
      -- pago (si el que está en curso aprueba, vuelven a `pagada`).
      update public.tickets set status = 'pendiente_pago', updated_at = now()
      where order_id = p_order_id and status = 'pagada';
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
