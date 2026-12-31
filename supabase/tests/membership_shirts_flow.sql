-- Remera sin cargo para afiliados (20280205100000) contra la base real del
-- stack local. Corre dentro de una transacción y hace rollback.

begin;

create function pg_temp.expect_error(p_sql text, p_code text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate <> p_code then
      raise exception 'Se esperaba % y llegó % (%): %', p_code, sqlstate, sqlerrm, p_sql;
    end if;
    return;
  end;
  raise exception 'Se esperaba % y no falló: %', p_code, p_sql;
end;
$$;

do $flow$
declare
  v_org uuid := '00000000-0000-4000-8000-000000000001';
  v_other_org uuid := gen_random_uuid();
  v_today date := plu_private.argentina_today();
  -- Períodos anclados a años fijos relativos a hoy, para no depender del mes.
  v_y int := extract(year from plu_private.argentina_today())::int;
  v_jan date := make_date(extract(year from plu_private.argentina_today())::int, 1, 1);
  v_a uuid;
  v_b uuid;
  v_c uuid;
  v_mem uuid;
  v_sub uuid;
  v_cycle uuid;
  v_shirt uuid;
  v_old_shirt uuid;
  v_d uuid;
  v_e uuid;
  v_res jsonb;
begin
  insert into public.athletes (full_name, email, document_id, gym)
  values ('Aaa Remera Uno', 'shirt-1@example.test', '30999701', 'Club') returning id into v_a;
  insert into public.athletes (full_name, email, document_id)
  values ('Aaa Remera Dos', 'shirt-2@example.test', '30999702') returning id into v_b;
  insert into public.athletes (full_name, email, document_id)
  values ('Aaa Remera Tres', 'shirt-3@example.test', '30999703') returning id into v_c;

  -- Sin afiliación no hay remera.
  assert public.athlete_get_membership_shirts(v_a, v_org) = '[]'::jsonb, 'sin afiliación';

  insert into public.memberships (athlete_id, year, status, start_date, expiration_date, member_code)
  values (v_a, v_y::text, 'pendiente_pago', v_today - 1, v_today + 300, 'SHIRT-TEST-1')
  returning id into v_mem;
  perform pg_temp.expect_error(
    format('select public.set_membership_shirt_size(%L, %L, ''M'', ''athlete'', ''t'', %L)', v_a, v_y, v_org),
    'PLU03');

  -- Cortesía activada desde el panel.
  perform public.staff_set_membership_status(v_mem, 'activa', 'staff', 'Prueba de remera', 'courtesy');
  v_res := public.athlete_get_membership_shirts(v_a, v_org);
  assert jsonb_array_length(v_res) = 1 and v_res->0->>'season' = v_y::text, 'cortesía: ' || v_res::text;
  assert public.athlete_get_membership_shirts(v_a, v_other_org) = '[]'::jsonb, 'otra organización';

  perform pg_temp.expect_error(
    format('select public.set_membership_shirt_size(%L, %L, ''XLL'', ''athlete'', ''t'', %L)', v_a, v_y, v_org),
    'PLU01');

  v_shirt := (public.set_membership_shirt_size(v_a, v_y::text, 'M', 'athlete', 't', v_org)->>'id')::uuid;
  perform public.set_membership_shirt_size(v_a, v_y::text, 'M', 'athlete', 't', v_org);
  perform public.set_membership_shirt_size(v_a, v_y::text, '4XL', 'staff', 'staff', v_org);

  -- El talle cambió mientras el staff miraba.
  perform pg_temp.expect_error(
    format('select public.staff_set_membership_shirt_delivery(%L, true, ''M'', ''staff'', %L)', v_shirt, v_org),
    'PLU05');
  perform pg_temp.expect_error(
    format('select public.staff_set_membership_shirt_delivery(%L, true, ''4XL'', ''staff'', %L)', v_shirt, v_other_org),
    'PLU02');

  v_res := public.staff_set_membership_shirt_delivery(v_shirt, true, '4XL', 'staff', v_org);
  assert v_res->>'deliveredAt' is not null, 'entrega';
  perform public.staff_set_membership_shirt_delivery(v_shirt, true, '4XL', 'staff', v_org);
  perform pg_temp.expect_error(
    format('select public.set_membership_shirt_size(%L, %L, ''S'', ''athlete'', ''t'', %L)', v_a, v_y, v_org),
    'PLU04');

  -- Repetir la misma operación no duplica la auditoría.
  assert (select count(*) from public.domain_audit_logs
          where entity_id = v_mem::text and action like 'membership_shirt.%') = 3, 'auditoría';

  -- Borrar y recargar la afiliación no habilita otra remera.
  perform public.delete_membership(v_mem, 'staff');
  v_res := public.staff_list_membership_shirts(v_org, v_y::text);
  assert exists (select 1 from jsonb_array_elements(v_res->'rows') r
                 where r->>'shirtId' = v_shirt::text and not (r->>'eligible')::boolean), 'entregada sin afiliación';
  insert into public.memberships (athlete_id, year, status, start_date, expiration_date, member_code)
  values (v_a, v_y::text, 'activa', v_today - 1, v_today + 300, 'SHIRT-TEST-1B')
  returning id into v_mem;
  assert public.athlete_get_membership_shirts(v_a, v_org)->0->>'deliveredAt' is not null, 'recarga';

  v_res := public.staff_set_membership_shirt_delivery(v_shirt, false, null, 'staff', v_org);
  assert v_res->>'deliveredAt' is null, 'deshacer';

  -- Renovación automática: la misma fila suma un ciclo del año siguiente.
  insert into public.memberships (athlete_id, year, status, start_date, expiration_date, member_code)
  values (v_b, (v_y - 2)::text, 'activa', (v_jan - interval '2 years')::date,
          (v_jan + interval '2 years')::date, 'SHIRT-TEST-2')
  returning id into v_sub;
  insert into public.membership_cycles (membership_id, starts_at, ends_at, status) values
    (v_sub, (v_jan - interval '2 years')::date, (v_jan - interval '1 year')::date, 'expired'),
    (v_sub, v_jan, (v_jan + interval '1 year')::date, 'active');
  insert into public.membership_cycles (membership_id, starts_at, ends_at, status)
  values (v_sub, (v_jan + interval '1 year')::date, (v_jan + interval '2 years')::date, 'active')
  returning id into v_cycle;

  v_res := public.athlete_get_membership_shirts(v_b, v_org);
  assert jsonb_array_length(v_res) = 2, 'renovaciones: ' || v_res::text;
  assert v_res->0->>'season' = v_y::text and not (v_res->0->>'scheduled')::boolean, 'ciclo actual';
  assert v_res->1->>'season' = (v_y + 1)::text and (v_res->1->>'scheduled')::boolean, 'ciclo próximo';

  -- Una remera pedida en un ciclo que ya terminó se puede entregar.
  insert into public.membership_shirts (organization_id, athlete_id, season, shirt_size)
  values (v_org, v_b, (v_y - 2)::text, 'S') returning id into v_old_shirt;
  perform public.staff_set_membership_shirt_delivery(v_old_shirt, true, 'S', 'staff', v_org);

  -- Reembolsar solo el ciclo próximo saca esa remera.
  v_old_shirt := (public.set_membership_shirt_size(v_b, (v_y + 1)::text, 'L', 'athlete', 't', v_org)->>'id')::uuid;
  update public.membership_cycles set status = 'refunded' where id = v_cycle;
  update public.memberships set expiration_date = (v_jan + interval '1 year')::date where id = v_sub;
  perform pg_temp.expect_error(
    format('select public.staff_set_membership_shirt_delivery(%L, true, ''L'', ''staff'', %L)', v_old_shirt, v_org),
    'PLU03');
  v_res := public.staff_list_membership_shirts(v_org, (v_y + 1)::text);
  assert not exists (select 1 from jsonb_array_elements(v_res->'rows') r where r->>'athleteId' = v_b::text),
    'ciclo reembolsado';

  -- Reactivar a mano una fila de otro año cuenta en el año nuevo.
  insert into public.memberships (athlete_id, year, status, start_date, expiration_date, member_code)
  values (v_c, (v_y - 2)::text, 'vencida', (v_jan - interval '2 years')::date,
          (v_jan - interval '1 year')::date, 'SHIRT-TEST-3')
  returning id into v_sub;
  insert into public.membership_cycles (membership_id, starts_at, ends_at, status)
  values (v_sub, (v_jan - interval '2 years')::date, (v_jan - interval '1 year')::date, 'expired');
  perform public.staff_set_membership_status(v_sub, 'activa', 'staff', 'Prueba de remera', 'cash');
  v_res := public.athlete_get_membership_shirts(v_c, v_org);
  assert jsonb_array_length(v_res) = 1
     and v_res->0->>'season' = extract(year from current_date)::int::text, 'reactivación: ' || v_res::text;

  -- Reembolsar la renovación cierra la fila, pero el ciclo ya cumplido vale.
  insert into public.athletes (full_name, email, document_id)
  values ('Aaa Remera Cuatro', 'shirt-4@example.test', '30999704') returning id into v_d;
  insert into public.memberships (athlete_id, year, status, start_date, expiration_date, member_code)
  values (v_d, (v_y - 2)::text, 'reembolsada', (v_jan - interval '2 years')::date,
          (v_jan + interval '1 year')::date, 'SHIRT-TEST-4')
  returning id into v_sub;
  insert into public.membership_cycles (membership_id, starts_at, ends_at, status) values
    (v_sub, (v_jan - interval '2 years')::date, (v_jan - interval '1 year')::date, 'expired'),
    (v_sub, (v_jan - interval '1 year')::date, (v_jan + interval '1 year')::date, 'refunded');
  insert into public.membership_shirts (organization_id, athlete_id, season, shirt_size)
  values (v_org, v_d, (v_y - 2)::text, 'M') returning id into v_old_shirt;
  perform public.staff_set_membership_shirt_delivery(v_old_shirt, true, 'M', 'staff', v_org);
  insert into public.membership_shirts (organization_id, athlete_id, season, shirt_size)
  values (v_org, v_d, (v_y - 1)::text, 'M') returning id into v_old_shirt;
  perform pg_temp.expect_error(
    format('select public.staff_set_membership_shirt_delivery(%L, true, ''M'', ''staff'', %L)', v_old_shirt, v_org),
    'PLU03');
  perform public.delete_membership(v_sub, 'staff');

  -- Reactivar a mano una fila sin ciclos conserva la remera del período anterior.
  insert into public.memberships (athlete_id, year, status, start_date, expiration_date, member_code)
  values (v_d, (v_y - 3)::text, 'activa', (v_jan - interval '3 years')::date, v_today + 30, 'SHIRT-TEST-5')
  returning id into v_sub;
  v_old_shirt := (public.set_membership_shirt_size(v_d, (v_y - 3)::text, 'S', 'athlete', 't', v_org)->>'id')::uuid;
  update public.memberships
  set status = 'vencida', expiration_date = (v_jan - interval '2 years')::date where id = v_sub;
  update public.membership_shirts
  set manual_covered_until = (v_jan - interval '2 years')::date where id = v_old_shirt;
  perform public.staff_set_membership_status(v_sub, 'activa', 'staff', 'Prueba de remera', 'cash');
  v_res := public.staff_list_membership_shirts(v_org, (v_y - 3)::text);
  assert exists (select 1 from jsonb_array_elements(v_res->'rows') r
                 where r->>'shirtId' = v_old_shirt::text and not (r->>'eligible')::boolean), 'período manual';
  perform public.staff_set_membership_shirt_delivery(v_old_shirt, true, 'S', 'staff', v_org);
  perform public.staff_set_membership_shirt_delivery(v_old_shirt, false, null, 'staff', v_org);
  perform public.staff_set_membership_status(v_sub, 'cancelada', 'staff', 'Prueba de remera');
  perform pg_temp.expect_error(
    format('select public.staff_set_membership_shirt_delivery(%L, true, ''S'', ''staff'', %L)', v_old_shirt, v_org),
    'PLU03');

  -- Padrón: abre en el año en curso, contacto solo al exportar y corte informado.
  insert into public.memberships (athlete_id, year, status, start_date, expiration_date, member_code)
  values (v_d, (v_y - 1)::text, 'activa', v_jan - 1, v_today + 30, 'SHIRT-TEST-6');
  v_res := public.staff_list_membership_shirts(v_org);
  assert (v_res->>'total')::int > 0, 'padrón por defecto';
  assert v_res->>'season' = v_y::text, 'temporada por defecto: ' || (v_res->>'season');
  assert not (v_res->'rows'->0 ? 'email'), 'el padrón no trae contacto';
  v_res := public.staff_list_membership_shirts(v_org, v_y::text, true, 1);
  assert (v_res->>'truncated')::boolean and jsonb_array_length(v_res->'rows') = 1, 'corte';
  assert v_res->'rows'->0 ? 'email', 'la exportación trae contacto';
  -- Todas las temporadas juntas, cada fila con la suya.
  v_res := public.staff_list_membership_shirts(v_org, null, false, 20000, true);
  assert (v_res->>'allSeasons')::boolean and v_res->>'season' is null, 'vista conjunta';
  assert (select count(distinct r->>'season') from jsonb_array_elements(v_res->'rows') r
          where r->>'athleteId' = v_b::text) = 2, 'un atleta en dos temporadas';
  assert not (v_res->'rows'->0 ? 'email'), 'la vista conjunta no trae contacto';
  v_res := public.staff_list_membership_shirts(v_org, null, true, 1, true);
  assert (v_res->>'truncated')::boolean and v_res->'rows'->0 ? 'email'
     and v_res->'rows'->0->>'season' = v_res->'seasons'->>0, 'corte conjunto';
  v_res := public.staff_list_membership_shirts(v_other_org, null, false, 20000, true);
  assert v_res->'rows' = '[]'::jsonb, 'vista conjunta vacía';
  v_res := public.staff_list_membership_shirts(v_other_org);
  assert v_res->'rows' = '[]'::jsonb and v_res->'seasons' = '[]'::jsonb
     and v_res->>'season' is null and not (v_res->>'truncated')::boolean, 'padrón vacío';

  -- La exportación dice quién entregó y cuándo se pidió; el padrón no.
  perform public.staff_set_membership_shirt_delivery(v_shirt, true, '4XL', 'staff', v_org);
  v_res := public.staff_list_membership_shirts(v_org, v_y::text, true);
  assert exists (select 1 from jsonb_array_elements(v_res->'rows') r
                 where r->>'shirtId' = v_shirt::text and r->>'deliveredBy' = 'staff'
                   and r->>'requestedAt' is not null), 'trazabilidad en la exportación';
  v_res := public.staff_list_membership_shirts(v_org, v_y::text);
  assert not (v_res->'rows'->0 ? 'deliveredBy'), 'el padrón no trae quién entregó';
  perform public.staff_set_membership_shirt_delivery(v_shirt, false, null, 'staff', v_org);

  -- Avisos por mail: solo a quien tiene derecho y no eligió, hasta tres veces.
  insert into public.athletes (full_name, email, document_id)
  values ('Aaa Remera Cinco', 'Shirt-5@example.test', '30999705') returning id into v_e;
  v_res := public.list_membership_shirt_reminders(v_org, 200);
  assert v_res::text not like '%' || v_e::text || '%', 'sin afiliación no se avisa';
  assert v_res::text not like '%' || v_a::text || '%', 'quien ya eligió no recibe aviso';
  insert into public.memberships (athlete_id, year, status, start_date, expiration_date, member_code) values
    (v_e, v_y::text, 'activa', v_today - 5, v_today + 30, 'SHIRT-TEST-7'),
    (v_e, (v_y + 1)::text, 'activa', v_today + 31, v_today + 390, 'SHIRT-TEST-8');
  select r into v_res from jsonb_array_elements(public.list_membership_shirt_reminders(v_org, 200)) r
  where r->>'athleteId' = v_e::text;
  assert v_res->>'season' = v_y::text and v_res->>'email' = 'shirt-5@example.test'
     and (v_res->>'stage')::int = 1, 'aviso: ' || coalesce(v_res::text, 'nada');

  -- Un envío que falla no suma, pero pasa al final de la cola.
  perform public.record_membership_shirt_reminder(v_org, v_e, v_y::text, 1, false);
  v_res := public.list_membership_shirt_reminders(v_org, 200, false, null, v_e);
  assert (v_res->0->>'stage')::int = 1 and v_res->0->>'season' = v_y::text, 'falla sin sumar';
  v_res := public.list_membership_shirt_reminders(v_org, 200);
  assert jsonb_array_length(v_res) = 1 or v_res->-1->>'athleteId' = v_e::text, 'falla al final';

  -- Primer mail: repetir el registro no suma y no se escribe por ninguna temporada.
  perform public.record_membership_shirt_reminder(v_org, v_e, v_y::text, 1, true);
  v_res := public.record_membership_shirt_reminder(v_org, v_e, v_y::text, 1, true);
  assert (v_res->>'sentCount')::int = 1, 'registro idempotente';
  assert public.list_membership_shirt_reminders(v_org, 200, false, null, v_e) = '[]'::jsonb, 'recién avisado';
  assert public.list_membership_shirt_reminders(v_org, 200, true, null, v_e) = '[]'::jsonb, 'manual antes de 48 h';

  -- A los tres días el staff puede adelantarlo; el automático espera siete.
  update public.membership_shirt_reminders set last_sent_at = now() - interval '3 days' where athlete_id = v_e;
  assert public.list_membership_shirt_reminders(v_org, 200, false, null, v_e) = '[]'::jsonb, 'automático a los 3 días';
  v_res := public.list_membership_shirt_reminders(v_org, 200, true, v_y::text, v_e);
  assert (v_res->0->>'stage')::int = 2, 'manual a los 3 días';
  select r into v_res from jsonb_array_elements(public.staff_list_membership_shirt_reminders(v_org)) r
  where r->>'athleteId' = v_e::text and r->>'season' = v_y::text;
  assert (v_res->>'canSend')::boolean and (v_res->>'sent')::int = 1 and v_res->>'nextAt' is not null
     and not v_res ? 'email', 'estado: ' || v_res::text;
  update public.membership_shirt_reminders set last_sent_at = now() - interval '7 days' where athlete_id = v_e;
  v_res := public.list_membership_shirt_reminders(v_org, 200, false, null, v_e);
  assert v_res->0->>'season' = v_y::text and (v_res->0->>'stage')::int = 2, 'recordatorio a los 7 días';

  -- El último sale 14 días después del segundo.
  perform public.record_membership_shirt_reminder(v_org, v_e, v_y::text, 2, true);
  update public.membership_shirt_reminders set last_sent_at = now() - interval '13 days' where athlete_id = v_e;
  assert public.list_membership_shirt_reminders(v_org, 200, false, null, v_e) = '[]'::jsonb, 'antes del último';
  update public.membership_shirt_reminders set last_sent_at = now() - interval '14 days' where athlete_id = v_e;
  v_res := public.list_membership_shirt_reminders(v_org, 200, false, null, v_e);
  assert (v_res->0->>'stage')::int = 3, 'último aviso';

  -- Con tres se termina esa temporada; la otra espera 30 días.
  perform public.record_membership_shirt_reminder(v_org, v_e, v_y::text, 3, true);
  assert public.list_membership_shirt_reminders(v_org, 200, false, null, v_e) = '[]'::jsonb, 'otra temporada enseguida';
  update public.membership_shirt_reminders set last_sent_at = now() - interval '31 days' where athlete_id = v_e;
  v_res := public.list_membership_shirt_reminders(v_org, 200, false, null, v_e);
  assert v_res->0->>'season' = (v_y + 1)::text and (v_res->0->>'stage')::int = 1, 'temporada siguiente';
  assert public.list_membership_shirt_reminders(v_org, 200, true, v_y::text, v_e) = '[]'::jsonb, 'nunca un cuarto mail';

  -- Mail rebotado o vacío: figura en el panel y no se le escribe.
  insert into public.email_suppressions (email, reason, source) values ('shirt-5@example.test', 'hard_bounce', 'manual');
  assert public.list_membership_shirt_reminders(v_org, 200, true, null, v_e) = '[]'::jsonb, 'mail rebotado';
  assert exists (select 1 from jsonb_array_elements(public.staff_list_membership_shirt_reminders(v_org)) r
                 where r->>'athleteId' = v_e::text and (r->>'undeliverable')::boolean
                   and not (r->>'canSend')::boolean), 'rebotado en el panel';
  delete from public.email_suppressions where email = 'shirt-5@example.test';

  -- Elegir el talle corta los avisos.
  perform public.set_membership_shirt_size(v_e, (v_y + 1)::text, 'M', 'athlete', 't', v_org);
  assert public.list_membership_shirt_reminders(v_org, 200, false, null, v_e) = '[]'::jsonb, 'ya eligió';
  delete from public.membership_shirts where athlete_id = v_e;

  perform pg_temp.expect_error(
    format('select public.record_membership_shirt_reminder(%L, %L, %L, 4, true)', v_org, v_e, v_y), 'PLU01');
  perform pg_temp.expect_error(
    format('select public.record_membership_shirt_reminder(%L, %L, %L, 1, true)', v_other_org, v_e, v_y), 'PLU02');
  update public.athletes set status = 'bloqueado' where id = v_e;
  assert public.list_membership_shirt_reminders(v_org, 200)::text not like '%' || v_e::text || '%',
    'cuenta bloqueada';
  assert public.list_membership_shirt_reminders(v_other_org) = '[]'::jsonb, 'otra organización';

  -- Vencida: no se cambia el talle pero se entrega.
  update public.memberships set status = 'vencida' where id = v_mem;
  perform pg_temp.expect_error(
    format('select public.set_membership_shirt_size(%L, %L, ''S'', ''athlete'', ''t'', %L)', v_a, v_y, v_org),
    'PLU03');
  perform public.staff_set_membership_shirt_delivery(v_shirt, true, '4XL', 'staff', v_org);
  perform public.staff_set_membership_shirt_delivery(v_shirt, false, null, 'staff', v_org);

  -- Cuenta bloqueada y afiliación dada de baja.
  update public.athletes set status = 'bloqueado' where id = v_a;
  perform pg_temp.expect_error(
    format('select public.staff_set_membership_shirt_delivery(%L, true, ''4XL'', ''staff'', %L)', v_shirt, v_org),
    'PLU03');
  update public.athletes set status = 'registrado' where id = v_a;
  perform public.staff_set_membership_status(v_mem, 'cancelada', 'staff', 'Prueba de remera');
  perform pg_temp.expect_error(
    format('select public.staff_set_membership_shirt_delivery(%L, true, ''4XL'', ''staff'', %L)', v_shirt, v_org),
    'PLU03');

  -- Borrar al atleta arrastra sus remeras.
  perform public.delete_athlete(v_a, 'staff');
  assert not exists (select 1 from public.membership_shirts where athlete_id = v_a), 'cascada';

  -- Nada de esto es alcanzable desde el navegador.
  assert not has_table_privilege('anon', 'public.membership_shirts', 'select'), 'anon tabla';
  assert not has_table_privilege('authenticated', 'public.membership_shirts', 'select'), 'auth tabla';
  assert not has_table_privilege('service_role', 'public.membership_shirts', 'insert'), 'escritura directa';
  assert not has_table_privilege('service_role', 'public.membership_shirt_reminders', 'select'), 'avisos tabla';
  assert not exists (
    select 1 from pg_proc p
    where p.proname like '%membership_shirt%'
      and (has_function_privilege('anon', p.oid, 'execute')
        or has_function_privilege('authenticated', p.oid, 'execute'))
  ), 'funciones expuestas';
  raise notice 'membership_shirts_flow OK';
end;
$flow$;

rollback;
