-- Reembolso del pago aprobado con otro pago en curso en la misma orden
-- (20280116110000): las entradas dejan de abrir la puerta. Contra las RPC
-- reales, en una transacción con rollback.
--
--   docker exec -i supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/ticket_refund_with_pending_payment.sql

begin;

do $flow$
declare
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_event public.events;
  v_type public.ticket_types;
  v_order uuid;
  v_day uuid;
  v_ticket public.tickets;
  v_status text;
  v_failed boolean;
begin
  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, rules)
  values ('test-refund-pending', 'Evento de prueba', 'Sede', 'CABA', now() - interval '1 day',
          now() + interval '2 days', true, 'inscripcion_abierta', 'ARS', '{"ticketsEnabled": true}'::jsonb)
  returning * into v_event;
  insert into public.event_days (event_id, day_index, label, date) values (v_event.id, 0, 'Día 1', v_today)
  returning id into v_day;
  insert into public.ticket_types (event_id, name, price, quota, active, qr_validity_mode, access_usage_mode)
  values (v_event.id, 'General', 25000, 50, true, 'event_days', 'once_total') returning * into v_type;
  insert into public.ticket_type_days values (v_type.id, v_day);

  -- 1. Un pago queda en curso, otro aprueba: la orden está paga.
  insert into public.ticket_orders (event_id, amount, status, provider, currency)
  values (v_event.id, 25000, 'creado', 'mercado_pago', 'ARS') returning id into v_order;
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode)
  values ('TCK-RWP-1', v_order, v_event.id, v_type.id, 'Titular', '30777701', 25000, 'pendiente_pago', 'event_days')
  returning * into v_ticket;
  perform public.apply_ticket_mercado_pago_payment(v_order, 'rwp-pay-b', 'pendiente', 25000, 'ARS');
  perform public.apply_ticket_mercado_pago_payment(v_order, 'rwp-pay-a', 'aprobado', 25000, 'ARS');
  select status into v_status from public.tickets where id = v_ticket.id;
  if v_status <> 'pagada' then raise exception '1. la entrada no quedó paga: %', v_status; end if;

  -- 2. Se reembolsa el aprobado y sigue el otro en curso: la orden no está
  --    paga y la entrada no abre la puerta.
  perform public.apply_ticket_mercado_pago_payment(v_order, 'rwp-pay-a', 'reembolsado', 25000, 'ARS');
  select status into v_status from public.ticket_orders where id = v_order;
  if v_status <> 'pendiente' then raise exception '2. la orden tendría que quedar pendiente: %', v_status; end if;
  select status into v_status from public.tickets where id = v_ticket.id;
  if v_status = 'pagada' then
    raise exception '2. el pago se reembolsó y la entrada sigue paga';
  end if;
  v_failed := false;
  begin
    perform public.staff_check_in_ticket(v_ticket.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
  exception when sqlstate 'PLU05' then
    v_failed := true;
  end;
  if not v_failed then raise exception '2. una entrada con el pago reembolsado entró'; end if;
  if exists (select 1 from public.check_ins where ticket_id = v_ticket.id) then
    raise exception '2. quedó un ingreso de la entrada reembolsada';
  end if;

  -- 3. El reembolso repetido (webhook duplicado) no cambia nada.
  perform public.apply_ticket_mercado_pago_payment(v_order, 'rwp-pay-a', 'reembolsado', 25000, 'ARS');
  select status into v_status from public.tickets where id = v_ticket.id;
  if v_status <> 'pendiente_pago' then raise exception '3. el reembolso repetido movió la entrada: %', v_status; end if;

  -- 4. Si el pago en curso aprueba, la entrada vuelve a estar paga y entra una vez.
  perform public.apply_ticket_mercado_pago_payment(v_order, 'rwp-pay-b', 'aprobado', 25000, 'ARS');
  select status into v_status from public.tickets where id = v_ticket.id;
  if v_status <> 'pagada' then raise exception '4. el segundo pago aprobó y la entrada no quedó paga: %', v_status; end if;
  perform public.staff_check_in_ticket(v_ticket.qr_token, 'Puerta', 'staff:test', 'gate_tickets');

  -- 5. Un pago en curso que llega tarde no desacredita una orden paga.
  insert into public.ticket_orders (event_id, amount, status, provider, currency)
  values (v_event.id, 25000, 'creado', 'mercado_pago', 'ARS') returning id into v_order;
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode)
  values ('TCK-RWP-2', v_order, v_event.id, v_type.id, 'Otra persona', '30777702', 25000, 'pendiente_pago', 'event_days')
  returning * into v_ticket;
  perform public.apply_ticket_mercado_pago_payment(v_order, 'rwp-pay-c', 'aprobado', 25000, 'ARS');
  perform public.apply_ticket_mercado_pago_payment(v_order, 'rwp-pay-d', 'pendiente', 25000, 'ARS');
  select status into v_status from public.tickets where id = v_ticket.id;
  if v_status <> 'pagada' then raise exception '5. un pago en curso tardío desacreditó la entrada: %', v_status; end if;

  -- 6. El reembolso simple sigue cancelando las entradas.
  perform public.apply_ticket_mercado_pago_payment(v_order, 'rwp-pay-d', 'cancelado', 25000, 'ARS');
  perform public.apply_ticket_mercado_pago_payment(v_order, 'rwp-pay-c', 'reembolsado', 25000, 'ARS');
  select status into v_status from public.tickets where id = v_ticket.id;
  if v_status <> 'cancelada' then raise exception '6. el reembolso simple no canceló la entrada: %', v_status; end if;

  raise notice 'OK: reembolsar el pago aprobado con otro en curso saca a las entradas de la puerta; el resto de las transiciones no cambia.';
end;
$flow$;

rollback;
