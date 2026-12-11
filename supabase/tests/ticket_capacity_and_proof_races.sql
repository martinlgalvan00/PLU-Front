-- Carreras de cupo y de estado en la compra (20280117100000).
-- Abre transacción y hace rollback: no deja fixtures.
--
--   docker exec -i supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/ticket_capacity_and_proof_races.sql

begin;

do $races$
declare
  v_event uuid := gen_random_uuid();
  v_type uuid := gen_random_uuid();
  v_mp_rejected uuid := gen_random_uuid();
  v_mp_pending_payment uuid := gen_random_uuid();
  v_mp_fresh uuid := gen_random_uuid();
  v_closed uuid := gen_random_uuid();
  v_empty uuid := gen_random_uuid();
  v_status text;
  v_failed boolean;
  v_def text;
begin
  insert into public.events (id, slug, title, venue, location, starts_at, ends_at, published)
  values (v_event, 'races-' || v_event, 'Races smoke', 'Test', 'Test',
          now() + interval '1 day', now() + interval '2 days', false);
  insert into public.ticket_types (id, event_id, name, price) values (v_type, v_event, 'Smoke', 15000);

  -- ── H7: Mercado Pago rechazado con la reserva vencida libera el cupo ──────
  insert into public.ticket_orders (
    id, event_id, buyer_name, buyer_email, amount, currency, provider,
    status, reference, reservation_expires_at
  ) values
    (v_mp_rejected, v_event, 'Rechazado', 'r@example.invalid', 15000, 'ARS', 'mercado_pago',
     'rechazado', 'RACE-R-' || v_mp_rejected, now() - interval '1 minute'),
    (v_mp_pending_payment, v_event, 'Otro pago', 'p@example.invalid', 15000, 'ARS', 'mercado_pago',
     'rechazado', 'RACE-P-' || v_mp_pending_payment, now() - interval '1 minute'),
    (v_mp_fresh, v_event, 'Reserva viva', 'f@example.invalid', 15000, 'ARS', 'mercado_pago',
     'rechazado', 'RACE-F-' || v_mp_fresh, now() + interval '10 minutes');
  insert into public.ticket_payments (order_id, external_payment_id, status, amount, currency)
  values (v_mp_pending_payment, 'race-pending-' || v_mp_pending_payment, 'pendiente', 15000, 'ARS');

  insert into public.tickets (ticket_code, order_id, event_id, attendee_name, attendee_dni,
                              ticket_type_id, unit_price, status, is_primary_credential)
  values
    ('RACE-R-' || v_mp_rejected, v_mp_rejected, v_event, 'R', '40999001', v_type, 15000, 'pendiente_pago', true),
    ('RACE-P-' || v_mp_pending_payment, v_mp_pending_payment, v_event, 'P', '40999002', v_type, 15000, 'pendiente_pago', true),
    ('RACE-F-' || v_mp_fresh, v_mp_fresh, v_event, 'F', '40999003', v_type, 15000, 'pendiente_pago', true);

  perform public.expire_ticket_reservations(now());

  select status into v_status from public.tickets where order_id = v_mp_rejected;
  if v_status <> 'cancelada' then
    raise exception '1. la entrada de una orden MP rechazada y vencida sigue %, ocupando cupo', v_status;
  end if;
  select status into v_status from public.ticket_orders where id = v_mp_rejected;
  if v_status <> 'rechazado' then
    raise exception '1b. la orden rechazada pasó a % (tiene que quedar rechazado)', v_status;
  end if;
  select status into v_status from public.tickets where order_id = v_mp_pending_payment;
  if v_status <> 'pendiente_pago' then
    raise exception '2. con otro pago en curso no se libera: quedó %', v_status;
  end if;
  select status into v_status from public.tickets where order_id = v_mp_fresh;
  if v_status <> 'pendiente_pago' then
    raise exception '3. con la reserva viva no se libera: quedó %', v_status;
  end if;

  -- ── Comprobante sobre una orden ya cerrada: no la revive ──────────────────
  insert into public.ticket_orders (id, event_id, buyer_name, buyer_email, amount, currency, provider,
                                    manual_payment_channel, status, reference)
  values (v_closed, v_event, 'Cerrada', 'c@example.invalid', 15000, 'ARS', 'manual',
          'bank_transfer', 'cancelado', 'RACE-C-' || v_closed);
  v_failed := false;
  begin
    perform public.register_ticket_payment_proof(v_closed, v_closed::text || '/tarde.jpg');
  exception when sqlstate 'PLU01' then
    v_failed := true;
  end;
  if not v_failed then raise exception '4. un comprobante reabrió una orden cancelada'; end if;
  select status into v_status from public.ticket_orders where id = v_closed;
  if v_status <> 'cancelado' then raise exception '4b. la orden cancelada quedó %', v_status; end if;

  -- ── Aprobar una orden pendiente sin entradas esperando el pago ────────────
  insert into public.ticket_orders (id, event_id, buyer_name, buyer_email, amount, currency, provider,
                                    manual_payment_channel, status, reference)
  values (v_empty, v_event, 'Vacía', 'e@example.invalid', 15000, 'ARS', 'manual',
          'cash_pitbull', 'pendiente', 'RACE-E-' || v_empty);
  insert into public.tickets (ticket_code, order_id, event_id, attendee_name, attendee_dni,
                              ticket_type_id, unit_price, status, is_primary_credential)
  values ('RACE-E-' || v_empty, v_empty, v_event, 'E', '40999004', v_type, 15000, 'cancelada', true);
  v_failed := false;
  begin
    perform public.staff_approve_ticket_order(v_empty, 'test', null);
  exception when sqlstate 'PLU03' then
    v_failed := true;
  end;
  if not v_failed then raise exception '5. se aprobó una orden con todas sus entradas canceladas'; end if;

  -- ── La reapertura bloquea el evento antes de contar el cupo ───────────────
  v_def := pg_get_functiondef('public.staff_reopen_cancelled_ticket_order(uuid, text, text)'::regprocedure);
  if position('from public.events where id = v_order.event_id for update' in v_def) = 0
     or position('from public.events where id = v_order.event_id for update' in v_def)
        > position('select limit_count into v_limit' in v_def) then
    raise exception '6. la reapertura cuenta el cupo antes de bloquear el evento';
  end if;

  raise notice 'OK: el rechazo de MP vencido libera cupo, un comprobante no revive una orden cerrada, no se aprueba una orden vacía y la reapertura bloquea el evento.';
end;
$races$;

rollback;
