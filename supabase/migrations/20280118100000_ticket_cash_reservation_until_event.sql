-- Efectivo en la sede: la reserva cubre el evento y el staff puede acreditarla.
--
-- La compra online con "Efectivo en el lugar" (cash_pitbull) nacía con una
-- reserva de 24 h (create_ticket_order_v3: 1440 minutos para toda orden
-- manual) y expire_ticket_reservations la cancelaba al día siguiente porque
-- no tenía comprobante, algo que el efectivo no tiene nunca. En la sede no
-- había salida:
--   - Acreditar (staff_settle_cancelled_ticket_order → reopen) fallaba con
--     "No hay comprobante para revisar";
--   - Aprobar: "La orden ya no admite aprobación";
--   - Rehabilitar: "La venció el sistema: acreditala con Acreditar".
-- Es el mismo problema que ya resolvió cash_checkout_deadline para las
-- inscripciones (20260820150000, 20260821120000): la plata se cobra en mano
-- el día del torneo, así que la ventana tiene que cubrir el evento entero.
--
--  1. La reserva cash_pitbull vence un día después del fin del evento (nunca
--     antes de las 24 h de siempre). Trigger en ticket_orders: no toca el
--     cuerpo de create_ticket_order_v3.
--  2. staff_reopen_cancelled_ticket_order acepta una orden cash_pitbull que
--     venció el sistema sin comprobante. El cupo se revalida igual: si se
--     ocupó, "Evento agotado" / "Entradas agotadas para …" (PLU04).
--  3. Las órdenes cash_pitbull abiertas se corren al plazo nuevo. Las ya
--     canceladas no se reviven solas: el staff las acredita en la sede.

create or replace function plu_private.ticket_cash_reservation_deadline(p_event_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public, plu_private
as $$
  select greatest(
    now() + interval '1 day',
    coalesce(
      (select e.ends_at + interval '1 day' from public.events e where e.id = p_event_id),
      now() + interval '1 day'
    )
  );
$$;

revoke all on function plu_private.ticket_cash_reservation_deadline(uuid)
  from public, anon, authenticated;

create or replace function plu_private.ticket_cash_reservation_until_event()
returns trigger
language plpgsql
security definer
set search_path = public, plu_private
as $$
begin
  if new.provider = 'manual'
     and new.manual_payment_channel = 'cash_pitbull'
     and new.status in ('creado', 'pendiente')
     and new.reservation_expires_at is not null then
    new.reservation_expires_at := greatest(
      new.reservation_expires_at,
      plu_private.ticket_cash_reservation_deadline(new.event_id)
    );
  end if;
  return new;
end;
$$;

revoke all on function plu_private.ticket_cash_reservation_until_event()
  from public, anon, authenticated;

drop trigger if exists ticket_orders_cash_reservation_until_event on public.ticket_orders;
create trigger ticket_orders_cash_reservation_until_event
  before insert or update of manual_payment_channel, reservation_expires_at on public.ticket_orders
  for each row execute function plu_private.ticket_cash_reservation_until_event();

create or replace function public.staff_reopen_cancelled_ticket_order(
  p_order_id uuid,
  p_actor text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.ticket_orders;
  v_tickets jsonb;
  v_reason text;
  v_limit int;
  v_reserved int;
  v_restoring int;
  v_type record;
begin
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null or char_length(v_reason) < 8 then
    raise exception 'El motivo tiene que tener al menos 8 caracteres.' using errcode = 'PLU01';
  end if;
  if p_actor is null or length(btrim(p_actor)) = 0 then
    raise exception 'La reapertura exige un responsable.' using errcode = 'PLU01';
  end if;

  select * into v_order from public.ticket_orders where id = p_order_id for update;
  if not found then
    raise exception 'Orden no encontrada.' using errcode = 'PLU02';
  end if;
  if v_order.provider <> 'manual' then
    raise exception 'Mercado Pago se revalida contra el proveedor, no se reabre a mano.'
      using errcode = 'PLU01';
  end if;
  if v_order.rejected_at is not null or v_order.status = 'rechazado' then
    raise exception 'Esta orden la rechazó Finanzas: no se reabre por este camino.'
      using errcode = 'PLU03';
  end if;
  -- La cancelación del staff (staff_cancel_ticket_order) marca cancelled_at;
  -- el vencimiento por falta de pago no. Una orden que alguien canceló a
  -- propósito vuelve solo por "Rehabilitar" (staff_reinstate_ticket_order),
  -- que exige el permiso de Finanzas. Reabrirla por acá la habilitaba con el
  -- permiso de puerta (admin.tickets.enable) y la orden volvía a aprobarse.
  if v_order.cancelled_at is not null then
    raise exception 'Esta orden la canceló el staff: se rehabilita desde Cobros, no se reabre.'
      using errcode = 'PLU03';
  end if;

  if v_order.status = 'pendiente' then
    select coalesce(jsonb_agg(to_jsonb(t.*) order by t.created_at), '[]'::jsonb) into v_tickets
    from public.tickets t where t.order_id = p_order_id;
    return jsonb_build_object('order', to_jsonb(v_order), 'tickets', v_tickets, 'duplicate', true);
  end if;
  if v_order.status <> 'cancelado' then
    raise exception 'La orden no está cancelada.' using errcode = 'PLU03';
  end if;
  -- 10/12: el efectivo en la sede no tiene comprobante nunca: la plata la ve
  -- el staff en caja. Las demás vías siguen exigiéndolo.
  if v_order.payment_proof_uploaded_at is null and v_order.payment_proof_path is null
     and v_order.manual_payment_channel is distinct from 'cash_pitbull' then
    raise exception 'No hay comprobante para revisar.' using errcode = 'PLU03';
  end if;

  -- 11/12: el evento se bloquea ANTES de contar, como en el alta
  -- (create_ticket_order_v3), "Rehabilitar" y la aprobación tardía de Mercado
  -- Pago. Sin esto, una reapertura y una compra simultáneas contaban las dos
  -- el mismo lugar libre y el evento quedaba sobrevendido. Orden de bloqueo:
  -- orden → evento → entradas, el mismo de apply_ticket_mercado_pago_payment.
  perform 1 from public.events where id = v_order.event_id for update;

  perform 1 from public.tickets where order_id = p_order_id for update;
  if not exists (select 1 from public.tickets where order_id = p_order_id) then
    raise exception 'La orden no tiene entradas.' using errcode = 'PLU03';
  end if;
  if exists (
    select 1 from public.tickets where order_id = p_order_id and status <> 'cancelada'
  ) then
    raise exception 'La orden tiene entradas que no están canceladas.' using errcode = 'PLU03';
  end if;

  -- El cupo se mide como en el alta: una credencial secundaria de entrenador
  -- no ocupa lugar. Las entradas de esta orden siguen `cancelada`, así que
  -- todavía no cuentan: hay que sumarlas a mano.
  select count(*) into v_restoring from public.tickets
  where order_id = p_order_id and is_primary_credential;

  select limit_count into v_limit from public.event_capacity_rules
  where event_id = v_order.event_id and scope = 'event' and key = '';
  if v_limit is not null then
    select count(*) into v_reserved from public.tickets
    where event_id = v_order.event_id and status <> 'cancelada' and is_primary_credential;
    if v_reserved + v_restoring > v_limit then
      raise exception 'Evento agotado.' using errcode = 'PLU04';
    end if;
  end if;

  for v_type in
    select tt.id, tt.name, tt.quota, count(*)::int as requested
    from public.tickets t
    join public.ticket_types tt on tt.id = t.ticket_type_id
    where t.order_id = p_order_id
      and t.is_primary_credential
      and tt.quota is not null
    group by tt.id, tt.name, tt.quota
  loop
    select count(*) into v_reserved from public.tickets
    where ticket_type_id = v_type.id and status <> 'cancelada' and is_primary_credential;
    if v_reserved + v_type.requested > v_type.quota then
      raise exception 'Entradas agotadas para %.', v_type.name using errcode = 'PLU04';
    end if;
  end loop;

  -- Sin plazo: queda en manos de Finanzas. Si el cron volviera a mirar una
  -- reserva vencida, el comprobante igual la frena; anular el plazo deja
  -- explícito que ya no es una reserva.
  update public.ticket_orders
  set status = 'pendiente',
      reservation_expires_at = null,
      updated_at = now()
  where id = p_order_id
  returning * into v_order;

  update public.tickets
  set status = 'pendiente_pago', updated_at = now()
  where order_id = p_order_id and status = 'cancelada';

  select coalesce(jsonb_agg(to_jsonb(t.*) order by t.created_at), '[]'::jsonb) into v_tickets
  from public.tickets t where t.order_id = p_order_id;

  insert into public.domain_audit_logs(
    action, entity_type, entity_id, actor_type, actor_id, metadata, organization_id
  ) values (
    'ticket_order.reopened', 'ticket_order', p_order_id::text, 'staff', btrim(p_actor),
    jsonb_build_object(
      'reason', v_reason,
      'previousStatus', 'cancelado',
      'proofUploadedAt', v_order.payment_proof_uploaded_at,
      'ticketsReopened', jsonb_array_length(v_tickets)
    ),
    coalesce(v_order.organization_id, '00000000-0000-4000-8000-000000000001'::uuid)
  );

  return jsonb_build_object('order', to_jsonb(v_order), 'tickets', v_tickets, 'duplicate', false);
end;
$$;

-- Las órdenes cash_pitbull abiertas pasan al plazo nuevo (el trigger lo
-- aplica al tocar reservation_expires_at).
update public.ticket_orders
set reservation_expires_at = reservation_expires_at
where provider = 'manual'
  and manual_payment_channel = 'cash_pitbull'
  and status in ('creado', 'pendiente')
  and reservation_expires_at is not null;

-- Guard: la reapertura tiene que conservar la excepción del efectivo. Si una
-- migración anterior (20280117100000) la redefinió sin ella, esto falla en
-- vez de dejar a la sede sin forma de acreditar.
do $verification$
begin
  if to_regprocedure('plu_private.ticket_cash_reservation_until_event()') is null
     or not exists (
       select 1 from pg_trigger
       where tgname = 'ticket_orders_cash_reservation_until_event'
         and tgrelid = 'public.ticket_orders'::regclass
     ) then
    raise exception '20280118100000: falta el trigger de la reserva en efectivo.';
  end if;
  if position('cash_pitbull' in pg_get_functiondef(
       'public.staff_reopen_cancelled_ticket_order(uuid, text, text)'::regprocedure)) = 0 then
    raise exception '20280118100000: staff_reopen_cancelled_ticket_order perdió la excepción del efectivo.';
  end if;
end $verification$;
