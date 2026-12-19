-- Analítica: la alerta de afiliación deja de marcar una baja hecha a propósito,
-- y el informe del evento sale agregado, sin filas personales.

create or replace function public.get_operational_alerts(
  p_organization_id uuid default '00000000-0000-4000-8000-000000000001'::uuid
) returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(row_to_json(alert) order by alert.priority desc, alert.occurred_at), '[]'::jsonb)
  from (
    select 'transfer_overdue'::text as kind, 'high'::text as priority,
      o.id::text as entity_id, o.reference as subject,
      'Comprobante pendiente de validación por más de 48 horas'::text as detail,
      o.payment_proof_uploaded_at as occurred_at
    from public.athlete_payment_orders o
    where o.organization_id = p_organization_id and o.status = 'validacion_manual'
      and o.payment_proof_uploaded_at < now() - interval '48 hours'
    union all
    select 'membership_activation_drift', 'high', o.id::text,
      coalesce(nullif(trim(a.full_name), ''), o.reference),
      case
        when m.status = 'cancelada' then
          'Afiliación dada de baja' || case
            when nullif(trim(m.manual_override_reason), '') is null then ''
            else ': ' || trim(m.manual_override_reason)
          end
        else 'Pago aprobado y la afiliación no quedó activa'
      end,
      greatest(o.updated_at, m.updated_at)
    from public.athlete_payment_orders o
    join public.membership_order_targets t on t.order_id = o.id
    join public.memberships m on m.id = t.membership_id
    join public.athletes a on a.id = o.athlete_id
    where o.organization_id = p_organization_id
      and o.status = 'aprobado'
      and m.status <> 'activa'
      -- Una baja con motivo la hizo el staff a propósito. No es un pago
      -- que se acreditó y nunca activó la afiliación.
      and not (
        m.status = 'cancelada'
        and nullif(trim(m.manual_override_reason), '') is not null
      )
    union all
    select 'financing_due_soon', 'high', o.id::text, o.reference,
      'Financiamiento habilitado vence en menos de 72 horas sin acreditación',
      o.financed_payment_due_at
    from public.athlete_payment_orders o
    where o.organization_id = p_organization_id
      and o.status in ('pendiente', 'validacion_manual')
      and o.financed_entitlements_at is not null
      and o.financed_payment_due_at is not null
      and o.financed_payment_due_at between now() and now() + interval '72 hours'
    union all
    select 'financing_overdue', 'high', o.id::text, o.reference,
      'Plazo de financiamiento vencido con derechos aún activos: el barrido no está corriendo',
      o.financed_payment_due_at
    from public.athlete_payment_orders o
    where o.organization_id = p_organization_id
      and o.status in ('pendiente', 'validacion_manual')
      and o.financed_entitlements_at is not null
      and o.financed_entitlements_revoked_at is null
      and o.financed_payment_due_at < now()
  ) alert;
$$;

revoke all on function public.get_operational_alerts(uuid) from public, anon, authenticated;
grant execute on function public.get_operational_alerts(uuid) to service_role;

-- Afiliaciones acreditadas en el período. El embudo online no las ve: la
-- mayoría se cobra por transferencia y no pasa por el checkout de Mercado Pago.
create or replace function public.get_analytics_membership_settlements(
  p_from timestamptz,
  p_to timestamptz,
  p_organization_id uuid default '00000000-0000-4000-8000-000000000001'::uuid
) returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'approved', count(*)::int,
    'online', count(*) filter (where o.method = 'mercado_pago')::int,
    'cash', count(*) filter (
      where o.method = 'manual_link' and o.manual_payment_channel = 'cash_pitbull'
    )::int,
    'transfer', count(*) filter (
      where o.method = 'manual_link'
        and coalesce(o.manual_payment_channel, 'bank_transfer') <> 'cash_pitbull'
    )::int
  )
  from public.athlete_payment_orders o
  where o.organization_id = p_organization_id
    and o.concept in ('membership', 'combo')
    and o.status = 'aprobado'
    and o.approved_at >= p_from
    and o.approved_at < p_to;
$$;

revoke all on function public.get_analytics_membership_settlements(timestamptz, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.get_analytics_membership_settlements(timestamptz, timestamptz, uuid)
  to service_role;

-- Informe de un evento: inscripciones, entradas, ingresos y visitas a sus
-- páginas. Todo el evento, no una ventana de 7/30/90 días. Las páginas vistas
-- salen de los agregados diarios, que no guardan visitante.
create or replace function public.get_event_analytics_report(
  p_event_slug text,
  p_organization_id uuid default '00000000-0000-4000-8000-000000000001'::uuid
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_event public.events;
  v_paths text[];
begin
  select * into v_event
  from public.events
  where organization_id = p_organization_id
    and slug = p_event_slug;

  if not found then
    return null;
  end if;

  v_paths := array['/evento/' || v_event.slug];
  if v_event.slug like 'pitbull%' then
    v_paths := v_paths || array['/pitbull', '/pitbull-classic'];
  end if;

  return jsonb_build_object(
    'event', jsonb_build_object(
      'slug', v_event.slug,
      'title', v_event.title,
      'status', v_event.status
    ),
    'registrations', jsonb_build_object(
      'total', (
        select count(*)::int from public.event_registrations r
        where r.event_id = v_event.id
      ),
      'confirmed', (
        select count(*)::int from public.event_registrations r
        where r.event_id = v_event.id and r.status = 'confirmada'
      )
    ),
    'tickets', jsonb_build_object(
      'paid', (
        select count(*)::int from public.tickets t
        where t.event_id = v_event.id
          and t.status = 'pagada'
          and t.is_primary_credential = true
      ),
      'ordersApproved', (
        select count(*)::int from public.ticket_orders o
        where o.event_id = v_event.id and o.status = 'aprobado'
      ),
      'collectedArs', (
        select coalesce(sum(o.amount), 0)
        from public.ticket_orders o
        where o.event_id = v_event.id
          and o.status = 'aprobado'
          and coalesce(o.currency, 'ARS') = 'ARS'
      )
    ),
    'checkIns', jsonb_build_object(
      'total', (
        select count(*)::int from public.check_ins c where c.event_id = v_event.id
      ),
      'athletes', (
        select count(*)::int from public.check_ins c
        where c.event_id = v_event.id and c.attendee_kind = 'athlete'
      ),
      'spectators', (
        select count(*)::int from public.check_ins c
        where c.event_id = v_event.id and c.attendee_kind <> 'athlete'
      ),
      'byDay', coalesce((
        select jsonb_agg(row_to_json(d) order by d.day)
        from (
          select
            (c.scanned_at at time zone 'America/Argentina/Buenos_Aires')::date as day,
            count(*)::int as entries,
            count(*) filter (where c.attendee_kind = 'athlete')::int as athletes,
            count(*) filter (where c.attendee_kind <> 'athlete')::int as spectators
          from public.check_ins c
          where c.event_id = v_event.id
          group by 1
        ) d
      ), '[]'::jsonb)
    ),
    'pages', jsonb_build_object(
      'pageviews', (
        select coalesce(sum(r.pageviews), 0)::int
        from public.analytics_daily_rollups r
        where r.organization_id = p_organization_id
          and (
            r.path = any (v_paths)
            or r.path like '/evento/' || v_event.slug || '/%'
          )
      ),
      'byPath', coalesce((
        select jsonb_agg(row_to_json(p) order by p.pageviews desc)
        from (
          select r.path, sum(r.pageviews)::int as pageviews
          from public.analytics_daily_rollups r
          where r.organization_id = p_organization_id
            and (
              r.path = any (v_paths)
              or r.path like '/evento/' || v_event.slug || '/%'
            )
          group by r.path
        ) p
      ), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.get_event_analytics_report(text, uuid)
  from public, anon, authenticated;
grant execute on function public.get_event_analytics_report(text, uuid)
  to service_role;
