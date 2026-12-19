-- Cancelar o confirmar una inscripción a mano cierra el cobro que quedó abierto.
--
-- Hasta acá `staff_set_registration_status` podía dejar la inscripción cancelada
-- o confirmada y la orden de transferencia seguía `pendiente`. La cola volvía a
-- pedir que se validara un cobro que la inscripción ya había dado por cerrado.
--
-- El cierre es solo de la orden de inscripción por transferencia, sin
-- comprobante y sin un intento de pago en curso:
--   · cancelada → la orden queda `cancelado` / `cancelled_by_staff`
--   · confirmada → la orden queda `cancelado` / `resolved_off_platform`
--     (el derecho se otorgó a mano; no se acredita este canal)
--
-- No se toca una orden de Mercado Pago, un combo, una afiliación, una orden ya
-- aprobada, ni una transferencia con comprobante: esa la sigue cerrando
-- Finanzas. Observar una inscripción no cierra el cobro. Un pago aprobado
-- sigue sin pisar una inscripción observada.

create or replace function public.staff_set_registration_status(
  p_registration_id uuid,
  p_status text,
  p_actor text,
  p_reason text,
  p_channel text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_registration public.event_registrations;
  v_previous text;
  v_organization_id uuid;
  v_order public.athlete_payment_orders;
  v_previous_order_status text;
  v_close_order boolean := false;
begin
  if p_status not in ('confirmada', 'observada', 'cancelada') then
    raise exception 'Estado de inscripcion no permitido desde el panel.' using errcode = 'PLU01';
  end if;
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'El cambio manual exige un motivo.' using errcode = 'PLU01';
  end if;
  if p_actor is null or length(trim(p_actor)) = 0 then
    raise exception 'El cambio manual exige un responsable.' using errcode = 'PLU01';
  end if;
  if p_channel is not null and p_channel not in (
    'bank_transfer', 'wise_transfer', 'cash', 'courtesy', 'error_correction', 'sponsor', 'other'
  ) then
    raise exception 'Canal de otorgamiento manual no reconocido.' using errcode = 'PLU01';
  end if;

  select * into v_registration from public.event_registrations
  where id = p_registration_id for update;
  if not found then
    raise exception 'Inscripcion no encontrada.' using errcode = 'PLU02';
  end if;

  v_previous := v_registration.status;
  if v_previous = p_status then
    return jsonb_build_object('registration', to_jsonb(v_registration), 'duplicate', true);
  end if;

  if p_status in ('confirmada', 'cancelada') and v_registration.payment_order_id is not null then
    select * into v_order
    from public.athlete_payment_orders
    where id = v_registration.payment_order_id
    for update;

    if found
       and v_order.concept = 'registration'
       and v_order.method = 'manual_link'
       and v_order.status in ('creado', 'pendiente', 'validacion_manual')
       and v_order.payment_proof_path is null
       and v_order.payment_proof_uploaded_at is null then
      if exists (
        select 1 from public.embedded_payment_attempts a
        where a.order_kind = 'athlete' and a.order_id = v_order.id
          and a.status in ('processing', 'submitted')
      ) then
        raise exception 'Hay un intento de pago en curso: esperá a que termine.' using errcode = 'PLU34';
      end if;
      v_close_order := true;
      v_previous_order_status := v_order.status;
    end if;
  end if;

  update public.event_registrations
  set status = p_status,
      manual_override_status = p_status,
      manual_override_channel = p_channel,
      manual_override_reason = trim(p_reason),
      manual_override_by = p_actor,
      manual_override_at = now(),
      updated_at = now()
  where id = p_registration_id
  returning * into v_registration;

  v_organization_id := v_registration.organization_id;

  -- El motivo entra al hilo con el estado que lo motivó. `status_change` es lo
  -- que distingue "esto lo escribió alguien al mover el estado" de una
  -- observación suelta.
  insert into public.domain_observations (
    organization_id, entity_type, entity_id, body, status_change, author
  )
  values (
    v_organization_id, 'registration', p_registration_id, trim(p_reason), p_status, p_actor
  );

  if v_close_order then
    update public.athlete_payment_orders
    set status = 'cancelado',
        cancelled_at = now(),
        cancellation_code = case
          when p_status = 'confirmada' then 'resolved_off_platform'
          else 'cancelled_by_staff'
        end,
        cancellation_reason = trim(p_reason),
        cancelled_by = p_actor,
        updated_at = now()
    where id = v_order.id
    returning * into v_order;

    perform plu_private.record_domain_audit(
      case
        when p_status = 'confirmada' then 'payment_order.resolved_off_platform'
        else 'payment_order.cancelled_by_staff'
      end,
      'athlete_payment_order',
      v_order.id::text,
      'staff',
      p_actor,
      jsonb_build_object(
        'concept', v_order.concept,
        'amount', v_order.amount,
        'previousStatus', v_previous_order_status,
        'reason', trim(p_reason),
        'registrationId', p_registration_id,
        'registrationStatus', p_status
      ),
      v_order.organization_id
    );
  elsif p_status = 'confirmada' and v_registration.payment_order_id is not null then
    -- Combo, Mercado Pago o transferencia con comprobante: se deja la marca
    -- de siempre, sin cerrar una orden que Finanzas todavía tiene que mirar.
    update public.athlete_payment_orders
    set cancellation_code = case
          when status = 'aprobado' then cancellation_code
          else 'resolved_off_platform'
        end,
        cancellation_reason = case
          when status = 'aprobado' then cancellation_reason
          else trim(p_reason)
        end,
        updated_at = now()
    where id = v_registration.payment_order_id;
  end if;

  perform plu_private.record_domain_audit(
    'registration.status_changed', 'event_registration', p_registration_id::text,
    'staff', p_actor,
    jsonb_build_object(
      'previousStatus', v_previous,
      'status', p_status,
      'reason', trim(p_reason),
      'channel', p_channel
    ),
    v_organization_id
  );

  return jsonb_build_object('registration', to_jsonb(v_registration), 'duplicate', false);
end;
$$;

revoke all on function public.staff_set_registration_status(uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.staff_set_registration_status(uuid, text, text, text, text)
  to service_role;

-- Inscripciones ya canceladas cuyo cobro de transferencia sigue abierto y sin
-- comprobante. El motivo y el responsable son los que quedaron en la baja.
do $$
declare
  v_row record;
begin
  for v_row in
    select
      o.id as order_id,
      o.concept,
      o.amount,
      o.status as previous_status,
      o.organization_id,
      r.id as registration_id,
      coalesce(nullif(btrim(r.manual_override_reason), ''), 'Inscripción cancelada.') as reason,
      coalesce(nullif(btrim(r.manual_override_by), ''), 'system:registration-cancel-close') as actor
    from public.event_registrations r
    join public.athlete_payment_orders o on o.id = r.payment_order_id
    where r.status = 'cancelada'
      and o.concept = 'registration'
      and o.method = 'manual_link'
      and o.status in ('creado', 'pendiente', 'validacion_manual')
      and o.payment_proof_path is null
      and o.payment_proof_uploaded_at is null
      and not exists (
        select 1 from public.embedded_payment_attempts a
        where a.order_kind = 'athlete' and a.order_id = o.id
          and a.status in ('processing', 'submitted')
      )
    for update of o
  loop
    update public.athlete_payment_orders
    set status = 'cancelado',
        cancelled_at = now(),
        cancellation_code = 'cancelled_by_staff',
        cancellation_reason = v_row.reason,
        cancelled_by = v_row.actor,
        updated_at = now()
    where id = v_row.order_id
      and status in ('creado', 'pendiente', 'validacion_manual');

    if found then
      perform plu_private.record_domain_audit(
        'payment_order.cancelled_by_staff',
        'athlete_payment_order',
        v_row.order_id::text,
        'staff',
        v_row.actor,
        jsonb_build_object(
          'concept', v_row.concept,
          'amount', v_row.amount,
          'previousStatus', v_row.previous_status,
          'reason', v_row.reason,
          'registrationId', v_row.registration_id,
          'registrationStatus', 'cancelada',
          'backfill', true
        ),
        v_row.organization_id
      );
    end if;
  end loop;
end
$$;

do $verification$
begin
  if to_regprocedure('public.staff_set_registration_status(uuid, text, text, text, text)') is null then
    raise exception 'Falta staff_set_registration_status(uuid, text, text, text, text).'
      using errcode = 'PLU01';
  end if;
end
$verification$;
