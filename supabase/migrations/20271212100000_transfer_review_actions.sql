-- Revisión de transferencias: cancelar, marcar comprobante falso y anular una
-- aprobación — PLU ARG
--
-- Hasta acá Finanzas tenía, sobre una transferencia de atleta, tres salidas:
-- aprobar, rechazar (con motivo) y dar de baja la fila. Faltaban tres:
--
--   1. Cancelar una orden abierta sin que nadie haya declarado nada. Rechazar
--      exige comprobante o declaración (no se rechaza lo que nadie mandó), así
--      que una orden abierta "muerta" solo podía esperar al vencimiento.
--   2. Marcar el comprobante como FALSO. Cierra la orden sin reintento y deja la
--      marca a la vista: si el mismo archivo aparece en otra orden, el panel
--      avisa (ver `content_sha256` más abajo).
--   3. Anular una aprobación cuando la plata nunca llegó. Es la única vía que
--      saca a una orden de `aprobado` sin Mercado Pago: revierte la afiliación
--      y la inscripción que habilitó, igual que la revocación del
--      financiamiento (`plu_private.revoke_financed_order`).
--
-- Las tres son exclusivas de `manual_link`: una orden de Mercado Pago se mueve
-- por webhook, y anular un cobro de la pasarela es un reembolso, no esto.
-- Cada guarda tiene su errcode para que la pantalla diga cuál es:
--
--   PLU31  la orden no está en un estado que admita la acción
--   PLU32  no hay comprobante que marcar
--   PLU34  hay un intento de pasarela en vuelo
--   PLU35  la orden tiene un cobro asentado en el libro de pagos
--   PLU36  el torneo de la inscripción ya empezó
--
-- Ninguna borra nada: el rastro queda en la orden (quién, cuándo, por qué) y en
-- `domain_audit_logs`.

-- ---------------------------------------------------------------------------
-- 1. Columnas de la orden
-- ---------------------------------------------------------------------------

alter table public.athlete_payment_orders
  add column if not exists proof_flagged_at timestamptz,
  add column if not exists proof_flagged_by text,
  add column if not exists proof_flag_reason text,
  add column if not exists approval_revoked_at timestamptz,
  add column if not exists approval_revoked_by text,
  add column if not exists approval_revoke_reason text;

comment on column public.athlete_payment_orders.proof_flagged_at is
  'Finanzas marcó el comprobante como falso. La orden queda cerrada sin reintento.';
comment on column public.athlete_payment_orders.approval_revoked_at is
  'Una aprobación manual anulada (la plata nunca llegó). Revierte lo que habilitó.';

-- ---------------------------------------------------------------------------
-- 2. Motivos de cierre
--
-- CUIDADO: la lista se reconstruye entera. Es la de 20261020100000 (nueve
-- valores) más los dos nuevos; el bloque de verificación del final afirma los
-- once uno por uno, como pide esa migración.
-- ---------------------------------------------------------------------------

do $$
begin
  alter table public.athlete_payment_orders
    drop constraint if exists athlete_payment_orders_cancellation_code_check;
  alter table public.athlete_payment_orders
    add constraint athlete_payment_orders_cancellation_code_check
    check (cancellation_code is null or cancellation_code in (
      'expired_without_payment',
      'expired_after_failed_attempt',
      'provider_cancelled',
      'cancelled_by_staff',
      'superseded_by_new_order',
      'resolved_off_platform',
      'closed_before_expiry',
      'financing_term_expired',
      'cancelled_by_athlete',
      -- Finanzas detectó un comprobante falso o adulterado.
      'proof_flagged_fraudulent',
      -- Finanzas anuló una aprobación manual: la plata nunca llegó.
      'approval_revoked_by_staff'
    ));
end
$$;

-- ---------------------------------------------------------------------------
-- 3. Huella del archivo
--
-- El navegador sube el comprobante directo a Storage y el servidor solo
-- registra la ruta, así que la huella la calcula el servidor después de
-- registrar (descarga el archivo y hace SHA-256). Nunca se acepta una huella
-- que mande el navegador: es justo lo que alguien que recicla un comprobante
-- querría falsear. Vive en el libro de archivos porque ahí está cada subida de
-- las tres fuentes (atleta, entrada, tienda).
-- ---------------------------------------------------------------------------

alter table public.payment_proof_files
  add column if not exists content_sha256 text,
  add column if not exists content_bytes bigint;

alter table public.payment_proof_files
  drop constraint if exists payment_proof_files_content_sha256_format;
alter table public.payment_proof_files
  add constraint payment_proof_files_content_sha256_format
  check (content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$');

create index if not exists payment_proof_files_content_sha256_idx
  on public.payment_proof_files (content_sha256)
  where content_sha256 is not null;

-- ---------------------------------------------------------------------------
-- 4. Helpers privados
-- ---------------------------------------------------------------------------

-- Cierra lo que una orden muerta dejaba vivo: la inscripción que la esperaba (o
-- que ya había confirmado) y, si el financiamiento había otorgado derechos, la
-- afiliación. Mismo efecto que `revoke_financed_order`, sin tocar el estado de
-- la orden (cada RPC lo fija con su propio motivo).
create or replace function plu_private.close_order_entitlements(
  p_order public.athlete_payment_orders,
  p_include_membership boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, plu_private
as $$
declare
  v_registrations int := 0;
  v_memberships int := 0;
  v_athlete_downgraded boolean := false;
begin
  with cancelled as (
    update public.event_registrations
    set status = 'cancelada', updated_at = now()
    where payment_order_id = p_order.id
      and status in ('pendiente_pago', 'confirmada')
    returning id
  )
  select count(*) into v_registrations from cancelled;

  -- Con ciclo proyectado, `athlete_order_project_membership` ya canceló el
  -- ciclo y, si no quedaba otro vigente, la afiliación. Sin ciclo (órdenes
  -- viejas o financiadas) la afiliación cuelga de `payment_order_id`.
  if p_include_membership and not exists (
    select 1 from public.membership_order_targets t where t.order_id = p_order.id
  ) then
    with cancelled as (
      update public.memberships
      set status = 'cancelada', updated_at = now()
      where payment_order_id = p_order.id
        and status in ('activa', 'pendiente_pago')
      returning id
    )
    select count(*) into v_memberships from cancelled;
  end if;

  if p_include_membership and not exists (
    select 1 from public.memberships m
    where m.athlete_id = p_order.athlete_id
      and m.status = 'activa'
      and coalesce(m.expiration_date, current_date - 1) >= current_date
  ) then
    update public.athletes
    set status = 'registrado', updated_at = now()
    where id = p_order.athlete_id and status = 'afiliado_activo';
    v_athlete_downgraded := found;
  end if;

  return jsonb_build_object(
    'registrationsCancelled', v_registrations,
    'membershipsCancelled', v_memberships,
    'athleteDowngraded', v_athlete_downgraded
  );
end;
$$;

revoke all on function plu_private.close_order_entitlements(public.athlete_payment_orders, boolean)
  from public, anon, authenticated;

create or replace function plu_private.assert_staff_reason(p_actor text, p_reason text)
returns void
language plpgsql
immutable
as $$
begin
  if p_actor is null or length(btrim(p_actor)) = 0 then
    raise exception 'Falta quién hace el cambio.' using errcode = 'PLU01';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 3 then
    raise exception 'Indicá el motivo (al menos 3 caracteres).' using errcode = 'PLU01';
  end if;
end;
$$;

revoke all on function plu_private.assert_staff_reason(text, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Cancelar una orden abierta
-- ---------------------------------------------------------------------------

create or replace function public.staff_cancel_athlete_payment_order(
  p_order_id uuid,
  p_actor text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public, plu_private
as $$
declare
  v_order public.athlete_payment_orders;
  v_previous_status text;
  v_closed jsonb;
begin
  perform plu_private.assert_staff_reason(p_actor, p_reason);

  select * into v_order from public.athlete_payment_orders where id = p_order_id for update;
  if not found then
    raise exception 'Orden no encontrada.' using errcode = 'PLU02';
  end if;
  if v_order.status = 'cancelado' then
    return jsonb_build_object('order', to_jsonb(v_order), 'duplicate', true);
  end if;
  if v_order.method <> 'manual_link' then
    raise exception 'Una orden de Mercado Pago se cierra por la pasarela.' using errcode = 'PLU31';
  end if;
  if v_order.status not in ('creado', 'pendiente', 'validacion_manual') then
    raise exception 'Solo se cancela una orden abierta. Si ya está aprobada, anulá la aprobación.'
      using errcode = 'PLU31';
  end if;
  if exists (
    select 1 from public.embedded_payment_attempts a
    where a.order_kind = 'athlete' and a.order_id = v_order.id
      and a.status in ('processing', 'submitted')
  ) then
    raise exception 'Hay un intento de pago en curso: esperá a que termine.' using errcode = 'PLU34';
  end if;

  v_previous_status := v_order.status;

  -- El cupón lo devuelve el trigger `release_discount_on_dead_order`.
  update public.athlete_payment_orders
  set status = 'cancelado',
      cancelled_at = now(),
      cancellation_code = 'cancelled_by_staff',
      cancellation_reason = btrim(p_reason),
      cancelled_by = p_actor,
      financed_entitlements_revoked_at = case
        when financed_entitlements_at is not null then now()
        else financed_entitlements_revoked_at
      end,
      updated_at = now()
  where id = p_order_id
  returning * into v_order;

  v_closed := plu_private.close_order_entitlements(
    v_order,
    v_order.financed_entitlements_at is not null
  );

  perform plu_private.record_domain_audit(
    'payment_order.cancelled_by_staff',
    'athlete_payment_order',
    p_order_id::text,
    'staff',
    p_actor,
    jsonb_build_object(
      'concept', v_order.concept,
      'amount', v_order.amount,
      'previousStatus', v_previous_status,
      'manualPaymentChannel', v_order.manual_payment_channel,
      'hadPaymentProof', v_order.payment_proof_path is not null,
      'reason', btrim(p_reason)
    ) || v_closed,
    v_order.organization_id
  );

  return jsonb_build_object('order', to_jsonb(v_order), 'duplicate', false) || v_closed;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Marcar el comprobante como falso (orden abierta)
-- ---------------------------------------------------------------------------

create or replace function public.staff_flag_athlete_payment_proof(
  p_order_id uuid,
  p_actor text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public, plu_private
as $$
declare
  v_order public.athlete_payment_orders;
  v_previous_status text;
  v_closed jsonb;
begin
  perform plu_private.assert_staff_reason(p_actor, p_reason);

  select * into v_order from public.athlete_payment_orders where id = p_order_id for update;
  if not found then
    raise exception 'Orden no encontrada.' using errcode = 'PLU02';
  end if;
  if v_order.proof_flagged_at is not null and v_order.status = 'cancelado' then
    return jsonb_build_object('order', to_jsonb(v_order), 'duplicate', true);
  end if;
  if v_order.method <> 'manual_link' then
    raise exception 'Una orden de Mercado Pago no tiene comprobante que marcar.' using errcode = 'PLU31';
  end if;
  if v_order.status not in ('pendiente', 'validacion_manual') then
    raise exception 'Solo se marca el comprobante de una orden en revisión. Si ya está aprobada, anulá la aprobación y marcalo ahí.'
      using errcode = 'PLU31';
  end if;
  if v_order.payment_proof_path is null then
    raise exception 'La orden no tiene comprobante que marcar.' using errcode = 'PLU32';
  end if;

  v_previous_status := v_order.status;

  update public.athlete_payment_orders
  set status = 'cancelado',
      cancelled_at = now(),
      cancellation_code = 'proof_flagged_fraudulent',
      cancellation_reason = btrim(p_reason),
      cancelled_by = p_actor,
      proof_flagged_at = now(),
      proof_flagged_by = p_actor,
      proof_flag_reason = btrim(p_reason),
      financed_entitlements_revoked_at = case
        when financed_entitlements_at is not null then now()
        else financed_entitlements_revoked_at
      end,
      updated_at = now()
  where id = p_order_id
  returning * into v_order;

  v_closed := plu_private.close_order_entitlements(
    v_order,
    v_order.financed_entitlements_at is not null
  );

  perform plu_private.record_domain_audit(
    'payment.proof_flagged_fraudulent',
    'athlete_payment_order',
    p_order_id::text,
    'staff',
    p_actor,
    jsonb_build_object(
      'concept', v_order.concept,
      'amount', v_order.amount,
      'previousStatus', v_previous_status,
      'manualPaymentChannel', v_order.manual_payment_channel,
      'paymentProofPath', v_order.payment_proof_path,
      'reason', btrim(p_reason)
    ) || v_closed,
    v_order.organization_id
  );

  return jsonb_build_object('order', to_jsonb(v_order), 'duplicate', false) || v_closed;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Anular una aprobación manual
--
-- Guardas extra, porque esto saca derechos ya otorgados:
--   * PLU35: si la orden tiene un cobro en `athlete_payments` (acreditación
--     forzada), el libro diría que entró plata que la orden ya no reconoce. Se
--     corrige desde el libro, no acá.
--   * PLU36: si el torneo de la inscripción ya empezó, sacarla dejaría
--     resultados y check-in colgando de una inscripción cancelada.
-- El cupón NO se devuelve (el trigger lo excluye a propósito para órdenes que
-- estuvieron aprobadas): ante un comprobante falso, devolverlo sería premiarlo.
-- ---------------------------------------------------------------------------

create or replace function public.staff_revoke_athlete_payment_approval(
  p_order_id uuid,
  p_actor text,
  p_reason text,
  p_flag_proof boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, plu_private
as $$
declare
  v_order public.athlete_payment_orders;
  v_flag boolean := coalesce(p_flag_proof, false);
  v_closed jsonb;
  v_event_started timestamptz;
begin
  perform plu_private.assert_staff_reason(p_actor, p_reason);

  select * into v_order from public.athlete_payment_orders where id = p_order_id for update;
  if not found then
    raise exception 'Orden no encontrada.' using errcode = 'PLU02';
  end if;
  if v_order.approval_revoked_at is not null and v_order.status = 'cancelado' then
    return jsonb_build_object('order', to_jsonb(v_order), 'duplicate', true);
  end if;
  if v_order.method <> 'manual_link' then
    raise exception 'Un cobro de Mercado Pago se devuelve con un reembolso, no se anula acá.'
      using errcode = 'PLU31';
  end if;
  if v_order.status <> 'aprobado' then
    raise exception 'Solo se anula una orden aprobada.' using errcode = 'PLU31';
  end if;
  if v_flag and v_order.payment_proof_path is null then
    raise exception 'La orden no tiene comprobante que marcar.' using errcode = 'PLU32';
  end if;
  if exists (
    select 1 from public.athlete_payments p
    where p.order_id = v_order.id and p.status in ('aprobado', 'reembolsado')
  ) then
    raise exception 'La orden tiene un cobro asentado en el libro de pagos: corregilo desde el libro.'
      using errcode = 'PLU35';
  end if;

  select min(e.starts_at) into v_event_started
  from public.event_registrations r
  join public.events e on e.id = r.event_id
  where r.payment_order_id = v_order.id
    and r.status = 'confirmada'
    and e.starts_at is not null
    and e.starts_at <= now();
  if v_event_started is not null then
    raise exception 'El torneo de esta inscripción ya empezó: corregila desde la inscripción.'
      using errcode = 'PLU36';
  end if;

  update public.athlete_payment_orders
  set status = 'cancelado',
      cancelled_at = now(),
      cancellation_code = case when v_flag then 'proof_flagged_fraudulent' else 'approval_revoked_by_staff' end,
      cancellation_reason = btrim(p_reason),
      cancelled_by = p_actor,
      approval_revoked_at = now(),
      approval_revoked_by = p_actor,
      approval_revoke_reason = btrim(p_reason),
      proof_flagged_at = case when v_flag then now() else proof_flagged_at end,
      proof_flagged_by = case when v_flag then p_actor else proof_flagged_by end,
      proof_flag_reason = case when v_flag then btrim(p_reason) else proof_flag_reason end,
      updated_at = now()
  where id = p_order_id
  returning * into v_order;

  v_closed := plu_private.close_order_entitlements(
    v_order,
    v_order.concept in ('membership', 'combo')
  );

  perform plu_private.record_domain_audit(
    'payment.approval_revoked',
    'athlete_payment_order',
    p_order_id::text,
    'staff',
    p_actor,
    jsonb_build_object(
      'concept', v_order.concept,
      'amount', v_order.amount,
      'approvedAt', v_order.approved_at,
      'manualPaymentChannel', v_order.manual_payment_channel,
      'proofFlagged', v_flag,
      'reason', btrim(p_reason)
    ) || v_closed,
    v_order.organization_id
  );

  return jsonb_build_object('order', to_jsonb(v_order), 'duplicate', false) || v_closed;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Huella: registrar y buscar repetidos
-- ---------------------------------------------------------------------------

create or replace function public.staff_record_payment_proof_fingerprint(
  p_bucket text,
  p_path text,
  p_sha256 text,
  p_bytes bigint
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Huella inválida.' using errcode = 'PLU01';
  end if;
  update public.payment_proof_files
  set content_sha256 = p_sha256,
      content_bytes = p_bytes
  where bucket = p_bucket and path = p_path
    and content_sha256 is distinct from p_sha256;
  return found;
end;
$$;

-- Todo lo que hace falta para revisar una transferencia de atleta, en una sola
-- consulta (la instancia tiene 15 slots de pooler): la orden, la persona, el
-- evento (de donde sale la cuenta que cobra), el archivo con su huella, los
-- otros archivos con la misma huella y el historial de la persona.
create or replace function public.staff_athlete_payment_review_context(p_order_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_order public.athlete_payment_orders;
  v_athlete jsonb;
  v_event jsonb;
  v_file public.payment_proof_files;
  v_duplicates jsonb := '[]'::jsonb;
  v_counts jsonb;
  v_recent jsonb;
begin
  select * into v_order from public.athlete_payment_orders where id = p_order_id;
  if not found then
    raise exception 'Orden no encontrada.' using errcode = 'PLU02';
  end if;

  select jsonb_build_object(
    'id', a.id, 'fullName', a.full_name, 'email', a.email, 'documentId', a.document_id
  ) into v_athlete
  from public.athletes a where a.id = v_order.athlete_id;

  select jsonb_build_object(
    'id', e.id, 'title', e.title, 'slug', e.slug, 'startsAt', e.starts_at,
    'bankTransferAlias', e.bank_transfer_alias,
    'bankTransferCbu', e.bank_transfer_cbu,
    'bankTransferHolder', e.bank_transfer_holder,
    'bankTransferProfileId', e.bank_transfer_profile_id
  ) into v_event
  from public.event_registrations r
  join public.events e on e.id = r.event_id
  where r.payment_order_id = v_order.id
  order by r.created_at desc
  limit 1;

  if v_order.payment_proof_path is not null then
    select * into v_file from public.payment_proof_files f
    where f.source = 'athlete' and f.order_id = v_order.id and f.path = v_order.payment_proof_path
    order by f.uploaded_at desc
    limit 1;
  end if;

  if v_file.content_sha256 is not null then
    select coalesce(jsonb_agg(d order by d->>'uploadedAt' desc), '[]'::jsonb) into v_duplicates
    from (
      select jsonb_build_object(
        'source', f.source,
        'orderId', f.order_id,
        'uploadedAt', f.uploaded_at,
        'status', o.status,
        'concept', o.concept,
        'amount', o.amount,
        'athleteName', a.full_name,
        'sameAthlete', o.athlete_id = v_order.athlete_id,
        'flagged', o.proof_flagged_at is not null
      ) as d
      from public.payment_proof_files f
      left join public.athlete_payment_orders o on f.source = 'athlete' and o.id = f.order_id
      left join public.athletes a on a.id = o.athlete_id
      where f.content_sha256 = v_file.content_sha256
        and not (f.source = 'athlete' and f.order_id = v_order.id)
      limit 20
    ) dup;
  end if;

  select jsonb_build_object(
    'approved', count(*) filter (where o.status = 'aprobado'),
    'rejected', count(*) filter (where o.status = 'rechazado'),
    'cancelled', count(*) filter (where o.status = 'cancelado'),
    'flagged', count(*) filter (where o.proof_flagged_at is not null),
    'revoked', count(*) filter (where o.approval_revoked_at is not null),
    'open', count(*) filter (where o.status in ('creado', 'pendiente', 'validacion_manual'))
  ) into v_counts
  from public.athlete_payment_orders o
  where o.athlete_id = v_order.athlete_id
    and o.method = 'manual_link'
    and o.id <> v_order.id;

  select coalesce(jsonb_agg(r order by r->>'createdAt' desc), '[]'::jsonb) into v_recent
  from (
    select jsonb_build_object(
      'id', o.id,
      'concept', o.concept,
      'status', o.status,
      'amount', o.amount,
      'createdAt', o.created_at,
      'reason', coalesce(o.proof_flag_reason, o.approval_revoke_reason, o.rejection_reason, o.cancellation_reason),
      'flagged', o.proof_flagged_at is not null,
      'revoked', o.approval_revoked_at is not null
    ) as r
    from public.athlete_payment_orders o
    where o.athlete_id = v_order.athlete_id
      and o.method = 'manual_link'
      and o.id <> v_order.id
    order by o.created_at desc
    limit 5
  ) recent;

  return jsonb_build_object(
    'order', jsonb_build_object(
      'id', v_order.id,
      'concept', v_order.concept,
      'status', v_order.status,
      'amount', v_order.amount,
      'currency', v_order.currency,
      'reference', v_order.reference,
      'manualPaymentChannel', v_order.manual_payment_channel,
      'createdAt', v_order.created_at,
      'expiresAt', v_order.expires_at,
      'declaredAt', v_order.manual_payment_declared_at,
      'proofUploadedAt', v_order.payment_proof_uploaded_at,
      'approvedAt', v_order.approved_at,
      'proofFlaggedAt', v_order.proof_flagged_at,
      'proofFlaggedBy', v_order.proof_flagged_by,
      'proofFlagReason', v_order.proof_flag_reason,
      'approvalRevokedAt', v_order.approval_revoked_at,
      'approvalRevokedBy', v_order.approval_revoked_by,
      'approvalRevokeReason', v_order.approval_revoke_reason
    ),
    'athlete', v_athlete,
    'event', v_event,
    'proof', case when v_order.payment_proof_path is null then null else jsonb_build_object(
      'bucket', v_file.bucket,
      'path', v_order.payment_proof_path,
      'sha256', v_file.content_sha256,
      'bytes', v_file.content_bytes
    ) end,
    'duplicates', v_duplicates,
    'history', jsonb_build_object('counts', v_counts, 'recent', v_recent)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Permisos: solo el servidor
-- ---------------------------------------------------------------------------

revoke all on function public.staff_cancel_athlete_payment_order(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.staff_cancel_athlete_payment_order(uuid, text, text)
  to service_role;

revoke all on function public.staff_flag_athlete_payment_proof(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.staff_flag_athlete_payment_proof(uuid, text, text)
  to service_role;

revoke all on function public.staff_revoke_athlete_payment_approval(uuid, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.staff_revoke_athlete_payment_approval(uuid, text, text, boolean)
  to service_role;

revoke all on function public.staff_record_payment_proof_fingerprint(text, text, text, bigint)
  from public, anon, authenticated;
grant execute on function public.staff_record_payment_proof_fingerprint(text, text, text, bigint)
  to service_role;

revoke all on function public.staff_athlete_payment_review_context(uuid)
  from public, anon, authenticated;
grant execute on function public.staff_athlete_payment_review_context(uuid)
  to service_role;

-- ---------------------------------------------------------------------------
-- 10. Verificación
-- ---------------------------------------------------------------------------

do $verification$
declare
  v_def text;
  v_code text;
  v_fn text;
begin
  select pg_get_constraintdef(oid) into v_def
  from pg_constraint
  where conname = 'athlete_payment_orders_cancellation_code_check';
  foreach v_code in array array[
    'expired_without_payment', 'expired_after_failed_attempt', 'provider_cancelled',
    'cancelled_by_staff', 'superseded_by_new_order', 'resolved_off_platform',
    'closed_before_expiry', 'financing_term_expired', 'cancelled_by_athlete',
    'proof_flagged_fraudulent', 'approval_revoked_by_staff'
  ] loop
    if position(quote_literal(v_code) in v_def) = 0 then
      raise exception 'Falta el motivo de cierre %.', v_code;
    end if;
  end loop;

  foreach v_fn in array array[
    'staff_cancel_athlete_payment_order',
    'staff_flag_athlete_payment_proof',
    'staff_revoke_athlete_payment_approval',
    'staff_record_payment_proof_fingerprint',
    'staff_athlete_payment_review_context'
  ] loop
    if exists (
      select 1 from information_schema.role_routine_grants
      where routine_schema = 'public' and routine_name = v_fn
        and grantee in ('anon', 'authenticated')
    ) then
      raise exception '% quedó expuesta al navegador.', v_fn;
    end if;
  end loop;

  if not exists (
    select 1 from pg_trigger
    where tgname = 'release_discount_on_dead_order' and not tgisinternal
  ) then
    raise exception 'Falta el trigger que devuelve el cupón de una orden muerta.';
  end if;
end
$verification$;
