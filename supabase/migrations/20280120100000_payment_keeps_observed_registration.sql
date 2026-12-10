-- Un pago acreditado no pisa una inscripción observada.
--
-- `approve_athlete_payment_order`, `staff_force_settle_payment_order` y
-- `athlete_confirm_manual_payment` (con financiación) pasaban a 'confirmada'
-- TODA inscripción de la orden, sin mirar en qué estado estaba. Una inscripción
-- que el staff marcó 'observada' (categoría, documentación: algo para revisar
-- antes de competir) quedaba confirmada al aprobarse su pago, y el QR del
-- atleta abría la puerta y la entrada en calor sin esa revisión. Lo mismo con
-- una inscripción cancelada a mano mientras la orden seguía abierta.
--
-- Ahora sólo se confirman las que esperan el pago ('pendiente_pago', y
-- 'pagada' si existiera). El pago se acredita igual: la orden queda aprobada
-- y la afiliación activa; la inscripción observada sigue observada hasta que
-- el staff la resuelva. La respuesta sigue trayendo la inscripción.
--
-- Cuerpos vigentes (20261031100000, 20260822100000 y 20260922100000) con ese
-- único cambio. No cambian firmas ni permisos. Matriz de canje, 10/12/2026.

CREATE OR REPLACE FUNCTION public.approve_athlete_payment_order(p_order_id uuid, p_actor text DEFAULT NULL::text, p_override_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_order public.athlete_payment_orders;
  v_membership public.memberships;
  v_registration public.event_registrations;
  v_previous_status text;
  v_override text;
  v_without_proof boolean := false;
begin
  select * into v_order from public.athlete_payment_orders where id = p_order_id for update;
  if not found then raise exception 'Orden no encontrada.' using errcode = 'PLU02'; end if;
  if v_order.method <> 'manual_link' then
    raise exception 'Los pagos de Mercado Pago solo se aprueban por webhook.' using errcode = 'PLU10';
  end if;
  if v_order.status = 'aprobado' then
    select * into v_membership from public.memberships where payment_order_id = p_order_id;
    select * into v_registration from public.event_registrations where payment_order_id = p_order_id;
    return jsonb_build_object(
      'order', to_jsonb(v_order),
      'membership', to_jsonb(v_membership),
      'registration', to_jsonb(v_registration),
      'duplicate', true
    );
  end if;
  if v_order.status not in ('pendiente', 'validacion_manual') then
    raise exception 'La orden ya no admite aprobacion.' using errcode = 'PLU10';
  end if;

  v_override := nullif(btrim(coalesce(p_override_reason, '')), '');

  if v_order.payment_proof_path is null
     and coalesce(v_order.manual_payment_channel, 'bank_transfer') <> 'cash_pitbull' then
    if v_override is null or char_length(v_override) < 8 then
      raise exception
        'Adjunta el comprobante o indica un motivo de override (minimo 8 caracteres) antes de aprobar.'
        using errcode = 'PLU10';
    end if;
    v_without_proof := true;
  end if;

  v_previous_status := v_order.status;
  update public.athlete_payment_orders
  set status = 'aprobado', approved_at = coalesce(approved_at, now()), updated_at = now()
  where id = p_order_id returning * into v_order;

  if v_order.concept in ('membership', 'combo') then
    update public.memberships set status = 'activa', updated_at = now()
    where payment_order_id = p_order_id returning * into v_membership;
    if v_membership.id is not null then
      update public.athletes set status = 'afiliado_activo', updated_at = now()
      where id = v_order.athlete_id;
    end if;
  end if;

  if v_order.concept in ('registration', 'combo') then
    update public.event_registrations set status = 'confirmada', updated_at = now()
    where payment_order_id = p_order_id
      and status in ('pendiente_pago', 'pagada')
    returning * into v_registration;
  end if;

  perform plu_private.record_domain_audit(
    'payment.approved_manually',
    'athlete_payment_order',
    p_order_id::text,
    'staff',
    p_actor,
    jsonb_build_object(
      'concept', v_order.concept,
      'amount', v_order.amount,
      'currency', v_order.currency,
      'reference', v_order.reference,
      'previousStatus', v_previous_status,
      'manualPaymentChannel', v_order.manual_payment_channel,
      'hasPaymentProof', v_order.payment_proof_path is not null,
      'overrideWithoutProof', v_without_proof,
      'overrideReason', case when v_without_proof then v_override else null end
    ),
    v_order.organization_id
  );

  select * into v_membership from public.memberships where payment_order_id = p_order_id;
  select * into v_registration from public.event_registrations where payment_order_id = p_order_id;
  return jsonb_build_object(
    'order', to_jsonb(v_order),
    'membership', to_jsonb(v_membership),
    'registration', to_jsonb(v_registration),
    'duplicate', false
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.staff_force_settle_payment_order(p_order_id uuid, p_actor text, p_reason text, p_reference text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_order public.athlete_payment_orders;
  v_membership public.memberships;
  v_registration public.event_registrations;
  v_payment public.athlete_payments;
  v_plan public.membership_plans;
  v_previous_status text;
  v_external_id text;
  v_duration int;
  v_start date;
  v_end date;
begin
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'La correccion manual exige un motivo.' using errcode = 'PLU01';
  end if;
  if p_actor is null or length(trim(p_actor)) = 0 then
    raise exception 'La correccion manual exige un responsable.' using errcode = 'PLU01';
  end if;

  select * into v_order from public.athlete_payment_orders
  where id = p_order_id for update;
  if not found then
    raise exception 'Orden no encontrada.' using errcode = 'PLU02';
  end if;

  -- Idempotente: repetir la acción sobre una orden ya acreditada no duplica el
  -- asiento contable ni vuelve a mover los derechos.
  if v_order.status = 'aprobado' then
    select * into v_membership from public.memberships where payment_order_id = p_order_id;
    select * into v_registration from public.event_registrations where payment_order_id = p_order_id;
    return jsonb_build_object(
      'order', to_jsonb(v_order), 'membership', to_jsonb(v_membership),
      'registration', to_jsonb(v_registration), 'duplicate', true
    );
  end if;

  -- El comprobante es la evidencia de que el dinero entró de verdad. Sin él
  -- esto sería indistinguible de regalar una afiliación.
  if v_order.payment_proof_path is null then
    raise exception 'Adjunta el comprobante del pago recibido antes de acreditarlo a mano.'
      using errcode = 'PLU10';
  end if;

  v_previous_status := v_order.status;
  v_external_id := 'manual-settlement:' || p_order_id::text;

  -- Asiento contable. Se inserta como pago propio en vez de pisar el intento
  -- fallido del proveedor: el reporte financiero lee `athlete_payments` con
  -- `status = 'aprobado'`, y el registro rechazado de Mercado Pago tiene que
  -- seguir existiendo para poder reconstruir qué pasó.
  insert into public.athlete_payments (
    order_id, external_payment_id, status, amount, currency, payer_email,
    status_detail, raw_payload, confirmed_at, organization_id
  ) values (
    p_order_id, v_external_id, 'aprobado', v_order.amount, upper(v_order.currency),
    v_order.payer_email,
    'Acreditacion manual: ' || trim(p_reason),
    jsonb_build_object(
      'source', 'manual_settlement',
      'actor', p_actor,
      'reason', trim(p_reason),
      'providerReference', p_reference,
      'previousOrderStatus', v_previous_status,
      'orderMethod', v_order.method
    ),
    now(), v_order.organization_id
  )
  on conflict (external_payment_id) do update set
    status = 'aprobado',
    amount = excluded.amount,
    status_detail = excluded.status_detail,
    raw_payload = excluded.raw_payload,
    confirmed_at = coalesce(public.athlete_payments.confirmed_at, excluded.confirmed_at),
    updated_at = now()
  returning * into v_payment;

  update public.athlete_payment_orders
  set status = 'aprobado',
      approved_at = coalesce(approved_at, now()),
      updated_at = now()
  where id = p_order_id
  returning * into v_order;

  if v_order.concept in ('membership', 'combo') then
    select * into v_membership from public.memberships
    where payment_order_id = p_order_id for update;

    if v_membership.id is not null then
      select * into v_plan from public.membership_plans where id = v_membership.plan_id;
      v_duration := case
        when v_plan.id is null then 365
        when v_plan.billing_frequency = 'monthly' then 30 * coalesce(v_plan.interval_count, 1)
        else 365 * coalesce(v_plan.interval_count, 1)
      end;

      -- Acreditar un pago viejo no puede dejar al socio activo y vencido a la
      -- vez: si el período ya no cubre, se abre uno nuevo desde hoy. Si todavía
      -- cubre se respeta, porque la vigencia ya pagada no se acorta ni se corre.
      -- Mismo criterio que `staff_set_membership_status`.
      if v_membership.expiration_date is null or v_membership.expiration_date < current_date then
        v_start := current_date;
        v_end := current_date + v_duration;
      else
        v_start := coalesce(v_membership.start_date, current_date);
        v_end := v_membership.expiration_date;
      end if;

      update public.memberships
      set status = 'activa',
          start_date = v_start,
          expiration_date = v_end,
          updated_at = now()
      where id = v_membership.id
      returning * into v_membership;

      insert into public.membership_cycles (
        membership_id, order_id, payment_id, starts_at, ends_at, status, organization_id
      ) values (
        v_membership.id, p_order_id, v_payment.id, v_start, v_end, 'active', v_order.organization_id
      )
      on conflict (membership_id, order_id) do update set
        payment_id = excluded.payment_id,
        starts_at = excluded.starts_at,
        ends_at = excluded.ends_at,
        status = 'active',
        updated_at = now();

      update public.athletes
      set status = 'afiliado_activo', updated_at = now()
      where id = v_order.athlete_id;
    end if;
  end if;

  if v_order.concept in ('registration', 'combo') then
    update public.event_registrations
    set status = 'confirmada', updated_at = now()
    where payment_order_id = p_order_id
      -- El cobro forzado es el camino de Finanzas después de un rechazo: la
      -- inscripción que el rechazo canceló vuelve a confirmarse (como antes de
      -- esta migración). Sólo la observada queda como estaba.
      and status in ('pendiente_pago', 'pagada', 'cancelada')
    returning * into v_registration;
  end if;

  perform plu_private.record_domain_audit(
    'payment.force_settled_manually',
    'athlete_payment_order',
    p_order_id::text,
    'staff',
    p_actor,
    jsonb_build_object(
      'concept', v_order.concept,
      'method', v_order.method,
      'amount', v_order.amount,
      'currency', v_order.currency,
      'reference', v_order.reference,
      'previousStatus', v_previous_status,
      'reason', trim(p_reason),
      'providerReference', p_reference,
      'externalPaymentId', v_external_id
    ),
    v_order.organization_id
  );

  if v_membership.id is not null then
    perform plu_private.record_domain_audit(
      'membership.activated_manually',
      'membership',
      v_membership.id::text,
      'staff',
      p_actor,
      jsonb_build_object(
        'via', 'force_settlement',
        'orderId', p_order_id,
        'memberCode', v_membership.member_code,
        'startDate', v_membership.start_date,
        'expirationDate', v_membership.expiration_date
      ),
      v_order.organization_id
    );
  end if;

  if v_registration.id is not null then
    perform plu_private.record_domain_audit(
      'registration.confirmed',
      'event_registration',
      v_registration.id::text,
      'staff',
      p_actor,
      jsonb_build_object('via', 'force_settlement', 'orderId', p_order_id),
      v_order.organization_id
    );
  end if;

  -- Una inscripción observada (o cancelada) no se confirmó: igual se devuelve.
  if v_registration.id is null then
    select * into v_registration from public.event_registrations where payment_order_id = p_order_id;
  end if;

  return jsonb_build_object(
    'order', to_jsonb(v_order),
    'membership', to_jsonb(v_membership),
    'registration', to_jsonb(v_registration),
    'payment', to_jsonb(v_payment),
    'duplicate', false
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.athlete_confirm_manual_payment(p_order_id uuid, p_athlete_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'plu_private'
AS $function$
declare
  v_order public.athlete_payment_orders;
  v_membership public.memberships;
  v_registration public.event_registrations;
  v_entitlements_granted boolean := false;
begin
  select * into v_order
  from public.athlete_payment_orders
  where id = p_order_id
  for update;

  if not found or v_order.athlete_id <> p_athlete_id then
    raise exception 'Orden no encontrada.' using errcode = 'PLU02';
  end if;
  if v_order.method <> 'manual_link'
     or coalesce(v_order.manual_payment_channel, 'bank_transfer')
       not in ('bank_transfer', 'cash_pitbull') then
    raise exception 'La orden no admite declaracion de pago manual.' using errcode = 'PLU10';
  end if;
  if v_order.status not in ('pendiente', 'validacion_manual') then
    raise exception 'La orden ya no admite esta declaracion.' using errcode = 'PLU10';
  end if;

  if v_order.manual_payment_declared_at is not null then
    select * into v_membership from public.memberships where payment_order_id = p_order_id;
    select * into v_registration from public.event_registrations where payment_order_id = p_order_id;
    return jsonb_build_object(
      'order', to_jsonb(v_order),
      'membership', to_jsonb(v_membership),
      'registration', to_jsonb(v_registration),
      'financed', v_order.financing_allowed,
      'entitlementsGranted', v_order.financed_entitlements_at is not null
        and v_order.financed_entitlements_revoked_at is null,
      'duplicate', true
    );
  end if;

  update public.athlete_payment_orders
  set status = 'validacion_manual',
      manual_payment_declared_at = now(),
      -- Una declaracion espera una decision humana; no es un checkout
      -- abandonado que el cron pueda cancelar por vencimiento.
      expires_at = null,
      financed_entitlements_at = case
        when financing_allowed then coalesce(financed_entitlements_at, now())
        else financed_entitlements_at
      end,
      financed_entitlements_revoked_at = case
        when financing_allowed then null else financed_entitlements_revoked_at
      end,
      -- El reloj del plazo arranca ACA, no cuando se creo la orden: no puede
      -- correr mientras el atleta ni siquiera aviso que va a pagar.
      financed_payment_due_at = case
        when financing_allowed then coalesce(
          financed_payment_due_at,
          now() + (coalesce(financing_term_days, 7) * interval '1 day')
        )
        else financed_payment_due_at
      end,
      updated_at = now()
  where id = p_order_id
  returning * into v_order;

  if v_order.financing_allowed then
    if v_order.concept in ('membership', 'combo') then
      update public.memberships
      set status = 'activa', updated_at = now()
      where payment_order_id = p_order_id
      returning * into v_membership;

      if v_membership.id is not null then
        update public.athletes
        set status = 'afiliado_activo', updated_at = now()
        where id = v_order.athlete_id;
        v_entitlements_granted := true;
      end if;
    end if;

    if v_order.concept in ('registration', 'combo') then
      update public.event_registrations
      set status = 'confirmada', updated_at = now()
      where payment_order_id = p_order_id
        and status in ('pendiente_pago', 'pagada')
      returning * into v_registration;
      v_entitlements_granted := v_entitlements_granted or v_registration.id is not null;
    end if;
  end if;

  perform plu_private.record_domain_audit(
    'payment.manual_declared_by_athlete',
    'athlete_payment_order',
    p_order_id::text,
    'athlete',
    p_athlete_id::text,
    jsonb_build_object(
      'concept', v_order.concept,
      'amount', v_order.amount,
      'currency', v_order.currency,
      'reference', v_order.reference,
      'manualPaymentChannel', v_order.manual_payment_channel,
      'financingAllowed', v_order.financing_allowed,
      'financedPaymentDueAt', v_order.financed_payment_due_at,
      'entitlementsGranted', v_entitlements_granted,
      'hasPaymentProof', v_order.payment_proof_path is not null
    ),
    v_order.organization_id
  );

  select * into v_membership from public.memberships where payment_order_id = p_order_id;
  select * into v_registration from public.event_registrations where payment_order_id = p_order_id;

  return jsonb_build_object(
    'order', to_jsonb(v_order),
    'membership', to_jsonb(v_membership),
    'registration', to_jsonb(v_registration),
    'financed', v_order.financing_allowed,
    'entitlementsGranted', v_entitlements_granted,
    'duplicate', false
  );
end;
$function$;

-- Ninguna de las tres vuelve a confirmar sin mirar el estado (el cobro
-- forzado suma 'cancelada' a la lista: nunca 'observada').
do $guard$
declare
  v_name text;
begin
  foreach v_name in array array[
    'approve_athlete_payment_order', 'staff_force_settle_payment_order', 'athlete_confirm_manual_payment'
  ] loop
    if position($q$status in ('pendiente_pago', 'pagada'$q$ in (
      select pg_get_functiondef(p.oid) from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = v_name
    )) = 0 then
      raise exception '% confirma inscripciones sin mirar su estado.', v_name;
    end if;
  end loop;
end;
$guard$;
