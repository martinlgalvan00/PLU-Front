-- Un pago acreditado no pisa una inscripción observada (20280120100000).
-- Las tres vías que acreditan el pago de un atleta: aprobación de Finanzas,
-- cobro forzado y declaración con financiación. Contra las RPC reales, en una
-- transacción con rollback.
--
--   docker exec -i supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/payment_keeps_observed_registration.sql

begin;

do $flow$
declare
  v_event uuid;
  v_seq int := 0;
  v_case record;
  v_athlete uuid;
  v_order uuid;
  v_registration uuid;
  v_result jsonb;
  v_status text;
  v_order_status text;
begin
  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, requires_membership, price)
  values ('test-observada-no-se-pisa', 'Evento de prueba', 'Sede', 'CABA', now() + interval '3 days',
          now() + interval '4 days', true, 'inscripcion_abierta', 'ARS', false, 15000)
  returning id into v_event;

  for v_case in
    select * from (values
      ('aprobación de Finanzas', 'approve', 'pendiente_pago', 'confirmada'),
      ('aprobación de Finanzas', 'approve', 'observada', 'observada'),
      ('aprobación de Finanzas', 'approve', 'cancelada', 'cancelada'),
      ('cobro forzado', 'force', 'pendiente_pago', 'confirmada'),
      ('cobro forzado', 'force', 'observada', 'observada'),
      -- Después de un rechazo, Finanzas cobra a la fuerza: la inscripción vuelve.
      ('cobro forzado', 'force', 'cancelada', 'confirmada'),
      ('declaración financiada', 'financed', 'pendiente_pago', 'confirmada'),
      ('declaración financiada', 'financed', 'observada', 'observada')
    ) as c(label, via, before_status, after_status)
  loop
    v_seq := v_seq + 1;
    insert into public.athletes (full_name, document_id, email, status)
    values ('Atleta ' || v_seq, (40100000 + v_seq)::text, 'observada-' || v_seq || '@pluarg.test', 'registrado')
    returning id into v_athlete;
    insert into public.athlete_payment_orders (
      athlete_id, concept, amount, method, manual_payment_channel, status, payment_proof_path, financing_allowed
    ) values (
      v_athlete, 'registration', 15000, 'manual_link', 'bank_transfer',
      'validacion_manual', 'comprobantes/' || v_seq || '.pdf', v_case.via = 'financed'
    ) returning id into v_order;
    if v_case.via = 'financed' then
      update public.athlete_payment_orders set status = 'pendiente', payment_proof_path = null where id = v_order;
    end if;
    insert into public.event_registrations (event_id, athlete_id, division, category, status, payment_order_id)
    values (v_event, v_athlete, 'Open', 'Raw', v_case.before_status, v_order)
    returning id into v_registration;

    if v_case.via = 'approve' then
      v_result := public.approve_athlete_payment_order(v_order, 'staff:test');
    elsif v_case.via = 'force' then
      v_result := public.staff_force_settle_payment_order(v_order, 'staff:test', 'el pago llegó', 'REF-1');
    else
      v_result := public.athlete_confirm_manual_payment(v_order, v_athlete);
    end if;

    select status into v_status from public.event_registrations where id = v_registration;
    select status into v_order_status from public.athlete_payment_orders where id = v_order;
    if v_status <> v_case.after_status then
      raise exception '% con la inscripción %: quedó % (esperado %)',
        v_case.label, v_case.before_status, v_status, v_case.after_status;
    end if;
    -- El pago se acredita igual, observada o no.
    if v_case.via <> 'financed' and v_order_status <> 'aprobado' then
      raise exception '% con la inscripción %: la orden quedó %', v_case.label, v_case.before_status, v_order_status;
    end if;
    if v_case.via = 'financed' and v_order_status <> 'validacion_manual' then
      raise exception '% con la inscripción %: la orden quedó %', v_case.label, v_case.before_status, v_order_status;
    end if;
    -- La respuesta sigue trayendo la inscripción, con su estado real.
    if (v_result -> 'registration' ->> 'id')::uuid is distinct from v_registration
       or v_result -> 'registration' ->> 'status' <> v_case.after_status then
      raise exception '% con la inscripción %: la respuesta trae %', v_case.label, v_case.before_status, v_result -> 'registration';
    end if;
    raise notice 'ok: % · % → %', v_case.label, v_case.before_status, v_status;
  end loop;
end;
$flow$;

rollback;
