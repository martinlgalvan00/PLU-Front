-- Efectivo en la sede (20280118100000): la reserva cubre el evento y el staff
-- la acredita aunque la haya vencido el sistema. Transacción con rollback.
--
--   docker cp supabase/tests/ticket_cash_reservation_until_event.sql supabase_db_PLU-Front:/tmp/t.sql
--   MSYS_NO_PATHCONV=1 docker exec supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/t.sql

begin;

do $flow$
declare
  v_event public.events;
  v_type public.ticket_types;
  v_result jsonb;
  v_pending uuid;
  v_expired uuid;
  v_full uuid;
  v_transfer uuid;
  v_status text;
  v_ticket_status text;
  v_expires timestamptz;
  v_failed text;
begin
  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, rules)
  values ('test-cash-reservation', 'Evento de prueba', 'Sede', 'CABA', now() + interval '2 days',
          now() + interval '3 days', true, 'inscripcion_abierta', 'ARS', '{"ticketsEnabled": true}'::jsonb)
  returning * into v_event;
  insert into public.ticket_types (event_id, name, price, quota, active)
  values (v_event.id, 'General', 15000, 2, true)
  returning * into v_type;

  -- 1. Compra online en efectivo: la reserva llega hasta el día después del fin.
  v_result := public.create_ticket_order_v3('test-cash-reservation',
    jsonb_build_array(jsonb_build_object('fullName', 'Caro Efectivo', 'dni', '30999111', 'ticketTypeId', v_type.id)),
    jsonb_build_object('name', 'Caro', 'email', 'caro@example.com', 'provider', 'manual', 'manualPaymentChannel', 'cash_pitbull'),
    'cash-reservation-0001', repeat('c', 64), null);
  v_pending := (v_result -> 'order' ->> 'id')::uuid;
  select reservation_expires_at into v_expires from public.ticket_orders where id = v_pending;
  if v_expires < v_event.ends_at + interval '1 day' - interval '1 second' then
    raise exception 'FALLO: la reserva en efectivo vence % (antes del fin del evento + 1 día)', v_expires;
  end if;
  perform public.expire_ticket_reservations(now() + interval '25 hours');
  select status into v_status from public.ticket_orders where id = v_pending;
  if v_status <> 'pendiente' then
    raise exception 'FALLO: el vencimiento de 24 h canceló la reserva en efectivo (%)', v_status;
  end if;

  -- La transferencia conserva su plazo corto y, vencida sin comprobante, no
  -- se reabre: el cambio es sólo del efectivo.
  v_result := public.create_ticket_order_v3('test-cash-reservation',
    jsonb_build_array(jsonb_build_object('fullName', 'Tomi Transferencia', 'dni', '30999222', 'ticketTypeId', v_type.id)),
    jsonb_build_object('name', 'Tomi', 'email', 'tomi@example.com', 'provider', 'manual', 'manualPaymentChannel', 'bank_transfer'),
    'cash-reservation-0002', repeat('d', 64), null);
  v_transfer := (v_result -> 'order' ->> 'id')::uuid;
  select reservation_expires_at into v_expires from public.ticket_orders where id = v_transfer;
  if v_expires > now() + interval '25 hours' then
    raise exception 'FALLO: la transferencia heredó el plazo del efectivo (%)', v_expires;
  end if;
  perform public.expire_ticket_reservations(now() + interval '25 hours');
  select status into v_status from public.ticket_orders where id = v_transfer;
  if v_status <> 'cancelado' then
    raise exception 'FALLO: la transferencia sin comprobante debía vencer (%)', v_status;
  end if;
  v_failed := null;
  begin
    perform public.staff_settle_cancelled_ticket_order(v_transfer, 'staff:caja', 'dice que transfirió');
  exception when others then v_failed := sqlerrm;
  end;
  if v_failed is null or v_failed not ilike '%comprobante%' then
    raise exception 'FALLO: transferencia vencida sin comprobante debía pedirlo, dijo: %', coalesce(v_failed, 'nada (acreditó)');
  end if;

  -- 2. Dos órdenes en efectivo que el sistema ya había vencido (como las
  --    creadas antes de esta migración). Cupo 2: Caro + una de ellas.
  v_result := public.create_ticket_order_v3('test-cash-reservation',
    jsonb_build_array(jsonb_build_object('fullName', 'Fede Lleno', 'dni', '30999444', 'ticketTypeId', v_type.id)),
    jsonb_build_object('name', 'Fede', 'email', 'fede@example.com', 'provider', 'manual', 'manualPaymentChannel', 'cash_pitbull'),
    'cash-reservation-0004', repeat('f', 64), null);
  v_full := (v_result -> 'order' ->> 'id')::uuid;
  update public.ticket_orders set status = 'cancelado', updated_at = now() where id = v_full;
  update public.tickets set status = 'cancelada', updated_at = now() where order_id = v_full;

  v_result := public.create_ticket_order_v3('test-cash-reservation',
    jsonb_build_array(jsonb_build_object('fullName', 'Vero Vencida', 'dni', '30999333', 'ticketTypeId', v_type.id)),
    jsonb_build_object('name', 'Vero', 'email', 'vero@example.com', 'provider', 'manual', 'manualPaymentChannel', 'cash_pitbull'),
    'cash-reservation-0003', repeat('e', 64), null);
  v_expired := (v_result -> 'order' ->> 'id')::uuid;
  update public.ticket_orders set status = 'cancelado', updated_at = now() where id = v_expired;
  update public.tickets set status = 'cancelada', updated_at = now() where order_id = v_expired;

  -- En la sede, "Acreditar" cobra la vencida con lugar libre.
  v_result := public.staff_settle_cancelled_ticket_order(v_expired, 'staff:caja', 'pagó en efectivo en la sede');
  select status into v_status from public.ticket_orders where id = v_expired;
  select status into v_ticket_status from public.tickets where order_id = v_expired limit 1;
  if v_status <> 'aprobado' or v_ticket_status <> 'pagada' then
    raise exception 'FALLO: acreditar efectivo vencido (%, %)', v_status, v_ticket_status;
  end if;

  -- 3. La otra vencida ya no tiene lugar (Caro + Vero): error claro, nada cambia.
  v_failed := null;
  begin
    perform public.staff_settle_cancelled_ticket_order(v_full, 'staff:caja', 'pagó en efectivo en la sede');
  exception when others then v_failed := sqlerrm;
  end;
  if v_failed is null or v_failed not ilike '%agotad%' then
    raise exception 'FALLO: con el lugar ocupado debía decir agotado, dijo: %', coalesce(v_failed, 'nada (acreditó)');
  end if;
  select status into v_status from public.ticket_orders where id = v_full;
  if v_status <> 'cancelado' then
    raise exception 'FALLO: la orden sin lugar cambió de estado (%)', v_status;
  end if;

  raise notice 'OK: efectivo en la sede (reserva hasta el evento, acreditar vencida, sin lugar)';
end $flow$;

rollback;
