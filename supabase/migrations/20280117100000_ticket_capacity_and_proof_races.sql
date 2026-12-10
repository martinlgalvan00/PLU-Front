-- Carreras de cupo y de estado en la compra (auditoría del 10/12/2026).
--
-- 1. staff_reopen_cancelled_ticket_order contaba el cupo sin bloquear el
--    evento: "Acreditar" una orden vencida con comprobante y una compra al
--    mismo tiempo podían ocupar el mismo último lugar (101/100). Ahora bloquea
--    el evento antes de contar, como el resto de los caminos que suman cupo.
--    staff_settle_cancelled_ticket_order la llama, así que queda cubierta.
-- 2. register_ticket_payment_proof leía la orden sin lock y la pasaba a
--    `pendiente` sin mirar el estado: un comprobante en carrera con un rechazo
--    o un vencimiento revivía una orden con las entradas ya canceladas.
-- 3. staff_approve_ticket_order no aprueba una orden sin entradas esperando el
--    pago (red de seguridad del punto 2).
-- 4. expire_ticket_reservations (H7): las órdenes de Mercado Pago rechazadas
--    con la reserva vencida dejan de retener cupo.
--
-- Cuerpos copiados de su última definición; los cambios llevan "11/12".
-- Re-ejecutable.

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
  -- El efectivo en la sede no tiene comprobante nunca (20280118100000). Va
  -- también acá porque 20280118 se aplicó en la base real ANTES que esta: si
  -- esta corriera después sin la excepción, la pisaría.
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

create or replace function public.register_ticket_payment_proof(
  p_order_id uuid,
  p_proof_path text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.ticket_orders;
  v_folder text;
begin
  if p_proof_path is null or length(trim(p_proof_path)) = 0 then
    raise exception 'Falta la ruta del comprobante.' using errcode = 'PLU01';
  end if;

  -- 11/12: bloqueada. Leída sin lock, un comprobante subido justo cuando
  -- Finanzas rechazaba o el cron vencía la orden la volvía a `pendiente` con
  -- las entradas ya canceladas; aprobarla después dejaba una orden aprobada
  -- sin entradas válidas.
  select * into v_order from public.ticket_orders where id = p_order_id for update;
  if not found then
    raise exception 'Orden no encontrada.' using errcode = 'PLU02';
  end if;

  if v_order.provider <> 'manual' then
    raise exception 'Esta orden no admite comprobante de transferencia.' using errcode = 'PLU01';
  end if;

  if v_order.status not in ('creado', 'pendiente') then
    raise exception 'Esta orden ya no acepta comprobantes.' using errcode = 'PLU01';
  end if;

  v_folder := split_part(p_proof_path, '/', 1);
  if v_folder <> p_order_id::text then
    raise exception 'Ruta de comprobante invalida.' using errcode = 'PLU01';
  end if;

  update public.ticket_orders
    set
      payment_proof_path = p_proof_path,
      payment_proof_uploaded_at = now(),
      status = 'pendiente',
      updated_at = now()
    where id = p_order_id and status in ('creado', 'pendiente')
    returning * into v_order;

  return jsonb_build_object('order', to_jsonb(v_order));
end;
$$;

create or replace function public.staff_approve_ticket_order(
  p_order_id uuid,
  p_actor text default null,
  p_override_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.ticket_orders;
  v_tickets jsonb;
  v_override text;
  v_without_proof boolean := false;
  v_override_without_proof boolean := false;
begin
  select * into v_order from public.ticket_orders where id = p_order_id for update;
  if not found then raise exception 'Orden no encontrada.' using errcode = 'PLU02'; end if;
  if v_order.provider <> 'manual' then
    raise exception 'Mercado Pago solo se acredita por webhook.' using errcode = 'PLU01';
  end if;
  if v_order.status = 'aprobado' then
    select coalesce(jsonb_agg(to_jsonb(t.*)), '[]'::jsonb) into v_tickets
    from public.tickets t where t.order_id = p_order_id;
    return jsonb_build_object('order', to_jsonb(v_order), 'tickets', v_tickets, 'duplicate', true);
  end if;
  if v_order.status <> 'pendiente' then
    raise exception 'La orden ya no admite aprobacion.' using errcode = 'PLU03';
  end if;

  -- 11/12: una orden pendiente sin entradas esperando el pago no se aprueba.
  -- Antes quedaba `aprobado` con todas sus entradas canceladas: el comprador
  -- recibía la confirmación y la puerta le respondía "sin pago".
  perform 1 from public.tickets where order_id = p_order_id for update;
  if not exists (
    select 1 from public.tickets where order_id = p_order_id and status = 'pendiente_pago'
  ) then
    raise exception 'La orden no tiene entradas esperando el pago: revisala antes de aprobar.'
      using errcode = 'PLU03';
  end if;

  v_override := nullif(btrim(coalesce(p_override_reason, '')), '');
  v_without_proof := v_order.payment_proof_path is null;
  -- Efectivo en sede no genera archivo. Transferencia y Wise sin archivo
  -- solo pasan con un motivo auditado; el diálogo y esta función piden lo mismo.
  if v_without_proof and v_order.manual_payment_channel is distinct from 'cash_pitbull' then
    if v_override is null or char_length(v_override) < 8 then
      raise exception
        'Adjunta el comprobante o indica un motivo de override (minimo 8 caracteres) antes de aprobar.'
        using errcode = 'PLU03';
    end if;
    v_override_without_proof := true;
  end if;

  update public.ticket_orders set status = 'aprobado', reservation_expires_at = null, updated_at = now()
  where id = p_order_id returning * into v_order;
  update public.tickets set status = 'pagada', updated_at = now()
  where order_id = p_order_id and status = 'pendiente_pago';
  select coalesce(jsonb_agg(to_jsonb(t.*)), '[]'::jsonb) into v_tickets
  from public.tickets t where t.order_id = p_order_id;
  insert into public.domain_audit_logs(action, entity_type, entity_id, actor_type, actor_id, metadata)
  values(
    'ticket_order.approved', 'ticket_order', p_order_id::text, 'staff', p_actor,
    jsonb_build_object(
      'manualPaymentChannel', v_order.manual_payment_channel,
      'withoutProof', v_without_proof,
      'overrideWithoutProof', v_override_without_proof,
      'overrideReason', case when v_override_without_proof then v_override else null end
    )
  );
  return jsonb_build_object('order', to_jsonb(v_order), 'tickets', v_tickets, 'duplicate', false);
end $$;

create or replace function public.expire_ticket_reservations(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  with expired as (
    update public.ticket_orders o
    set status = 'cancelado', updated_at = now()
    where o.status in ('creado', 'pendiente')
      and o.reservation_expires_at is not null
      and o.reservation_expires_at <= p_now
      and not exists (
        select 1 from public.embedded_payment_attempts a
        where a.order_kind = 'ticket' and a.order_id = o.id
          and a.status in ('processing', 'submitted')
      )
      -- Ya hay un pago de Mercado Pago en curso para esta orden: lo resuelve el
      -- webhook o una persona, no el vencimiento de la reserva.
      and not exists (
        select 1 from public.ticket_payments p
        where p.order_id = o.id and p.status = 'pendiente'
      )
      -- Hay comprobante adjunto: esa orden la cierra una persona, no el cron.
      -- Misma regla que `expire_domain_orders` para afiliaciones.
      and o.payment_proof_uploaded_at is null
    returning o.id
  ), rejected as (
    -- 11/12 (H7): Mercado Pago rechazó el pago y la reserva ya venció. La
    -- orden queda `rechazado` (es lo que pasó), pero sus entradas dejan de
    -- ocupar cupo. Si después entra otro pago aprobado, la acreditación tardía
    -- vuelve a validar el cupo (apply_ticket_mercado_pago_payment) y, si no
    -- alcanza, marca la devolución.
    select o.id from public.ticket_orders o
    where o.provider = 'mercado_pago'
      and o.status = 'rechazado'
      and o.reservation_expires_at is not null
      and o.reservation_expires_at <= p_now
      and not exists (
        select 1 from public.embedded_payment_attempts a
        where a.order_kind = 'ticket' and a.order_id = o.id
          and a.status in ('processing', 'submitted')
      )
      and not exists (
        select 1 from public.ticket_payments p
        where p.order_id = o.id and p.status = 'pendiente'
      )
  ), cancelled as (
    update public.tickets t set status = 'cancelada', updated_at = now()
    where (t.order_id in (select id from expired) or t.order_id in (select id from rejected))
      and t.status = 'pendiente_pago'
    returning t.order_id
  )
  select count(distinct order_id) into v_count from cancelled;
  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.staff_reopen_cancelled_ticket_order(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.staff_reopen_cancelled_ticket_order(uuid, text, text)
  to service_role;
revoke all on function public.register_ticket_payment_proof(uuid, text) from public, anon, authenticated;
grant execute on function public.register_ticket_payment_proof(uuid, text) to service_role;
revoke all on function public.staff_approve_ticket_order(uuid, text, text) from public, anon, authenticated;
grant execute on function public.staff_approve_ticket_order(uuid, text, text) to service_role;
revoke all on function public.expire_ticket_reservations(timestamptz) from public, anon, authenticated;
grant execute on function public.expire_ticket_reservations(timestamptz) to service_role;

do $verify$
begin
  if position('from public.events where id = v_order.event_id for update' in
      pg_get_functiondef('public.staff_reopen_cancelled_ticket_order(uuid, text, text)'::regprocedure)) = 0 then
    raise exception 'staff_reopen_cancelled_ticket_order no bloquea el evento antes de contar el cupo.';
  end if;
  if position('status in (''creado'', ''pendiente'')' in
      pg_get_functiondef('public.register_ticket_payment_proof(uuid, text)'::regprocedure)) = 0 then
    raise exception 'register_ticket_payment_proof revive órdenes cerradas.';
  end if;
  if position('rejected as' in
      pg_get_functiondef('public.expire_ticket_reservations(timestamptz)'::regprocedure)) = 0 then
    raise exception 'expire_ticket_reservations no libera el cupo de órdenes rechazadas.';
  end if;
end
$verify$;
