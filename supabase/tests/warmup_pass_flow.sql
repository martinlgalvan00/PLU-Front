-- Entrada en calor habilitada por persona (20280124100000) contra las RPC reales. Corre
-- dentro de una transacción y hace rollback.
--
--   docker cp supabase/tests/warmup_pass_flow.sql supabase_db_PLU-Front:/tmp/t.sql
--   MSYS_NO_PATHCONV=1 docker exec supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/t.sql
--
-- staff_check_in_registration usa el reloj real: las jornadas se arman alrededor de hoy en
-- Argentina. Olga compite MAÑANA y no entrena a nadie; Pía también compite mañana y no
-- tiene excepción. Teo no tiene día. El evento "otro" no tiene jornada hoy.

begin;

do $flow$
declare
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_event public.events;
  v_other public.events;
  v_day_today uuid;
  v_day_tomorrow uuid;
  v_other_day uuid;
  v_olga uuid;
  v_pia uuid;
  v_teo uuid;
  r_olga uuid;
  r_pia uuid;
  r_teo uuid;
  r_olga_other uuid;
  v_rev_before text;
  v_result jsonb;
  v_list jsonb;
  v_entry jsonb;
  v_failed boolean;
begin
  insert into public.athletes (full_name, email, document_id) values
    ('Olga Organiza', 'warmup-pass-olga@example.test', '30999301') returning id into v_olga;
  insert into public.athletes (full_name, email, document_id) values
    ('Pía Mañana', 'warmup-pass-pia@example.test', '30999302') returning id into v_pia;
  insert into public.athletes (full_name, email, document_id) values
    ('Teo Singrilla', 'warmup-pass-teo@example.test', '30999303') returning id into v_teo;

  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, requires_membership)
  values ('test-warmup-pass', 'Evento de prueba', 'Sede', 'CABA', now() - interval '1 hour',
          now() + interval '2 days', true, 'inscripcion_abierta', 'ARS', false)
  returning * into v_event;
  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, requires_membership)
  values ('test-warmup-pass-otro', 'Otro evento', 'Sede', 'CABA', now() - interval '1 hour',
          now() + interval '3 days', true, 'inscripcion_abierta', 'ARS', false)
  returning * into v_other;

  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 0, 'Día 1', v_today) returning id into v_day_today;
  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 1, 'Día 2', v_today + 1) returning id into v_day_tomorrow;
  insert into public.event_days (event_id, day_index, label, date) values
    (v_other.id, 0, 'Día 1', v_today + 2) returning id into v_other_day;

  insert into public.event_registrations (event_id, athlete_id, division, category, status, event_day_id)
  values (v_event.id, v_olga, 'Open', 'Raw', 'confirmada', v_day_tomorrow) returning id into r_olga;
  insert into public.event_registrations (event_id, athlete_id, division, category, status, event_day_id)
  values (v_event.id, v_pia, 'Open', 'Raw', 'confirmada', v_day_tomorrow) returning id into r_pia;
  insert into public.event_registrations (event_id, athlete_id, division, category, status)
  values (v_event.id, v_teo, 'Open', 'Raw', 'confirmada') returning id into r_teo;
  insert into public.event_registrations (event_id, athlete_id, division, category, status, event_day_id)
  values (v_other.id, v_olga, 'Open', 'Raw', 'confirmada', v_other_day) returning id into r_olga_other;

  -- 1. Sin excepción, Olga no entra hoy a la entrada en calor (compite mañana).
  v_result := plu_private.registration_warmup_access(r_olga, now());
  if v_result ->> 'reason' <> 'not_today' or (v_result ->> 'pass')::boolean then
    raise exception '1: sin excepción es not_today: %', v_result;
  end if;
  v_failed := false;
  begin
    perform public.staff_check_in_registration(r_olga, 'Calentamiento', 'test', 'athletes_coaches');
  exception when sqlstate 'PLU16' then
    v_failed := true;
  end;
  if not v_failed then raise exception '1: sin excepción la entrada en calor se rechaza'; end if;

  v_rev_before := public.staff_get_event_checkin_allowlist_revision('test-warmup-pass');

  -- 2. La organización la habilita en este evento.
  insert into public.event_warmup_passes (event_id, athlete_id, created_by, note)
  values (v_event.id, v_olga, 'test', 'organizadora');

  -- 3. Cargar la excepción cambia la revisión: los teléfonos bajan la lista de nuevo.
  if public.staff_get_event_checkin_allowlist_revision('test-warmup-pass') = v_rev_before then
    raise exception '3: la excepción tiene que cambiar la revisión de la lista';
  end if;

  -- 4. Hoy pasa por la excepción y el ingreso queda en la ventana de calor.
  v_result := plu_private.registration_warmup_access(r_olga, now());
  if v_result ->> 'reason' <> 'pass' or not (v_result ->> 'allowed')::boolean or not (v_result ->> 'pass')::boolean then
    raise exception '4: con excepción es pass: %', v_result;
  end if;
  v_result := public.staff_check_in_registration(r_olga, 'Calentamiento', 'test', 'athletes_coaches');
  if v_result -> 'checkIn' ->> 'access_window_key' <> 'warmup:event_day:' || v_today then
    raise exception '4: el ingreso a calor tiene clave propia: %', v_result;
  end if;

  -- 5. Sigue siendo un ingreso por día.
  v_failed := false;
  begin
    perform public.staff_check_in_registration(r_olga, 'Calentamiento', 'test', 'athletes_coaches');
  exception when sqlstate 'PLU06' then
    v_failed := true;
  end;
  if not v_failed then raise exception '5: dos ingresos a calor el mismo día'; end if;

  -- 6. Mañana compite: la razón propia gana a la excepción.
  v_result := plu_private.registration_warmup_access(r_olga, now() + interval '1 day');
  if v_result ->> 'reason' <> 'competes' then
    raise exception '6: el día que compite es competes: %', v_result;
  end if;

  -- 7. Fuera de las jornadas del torneo la excepción no abre.
  v_result := plu_private.registration_warmup_access(r_olga, now() + interval '5 days');
  if v_result ->> 'reason' <> 'not_today' then
    raise exception '7: fuera de las jornadas no abre: %', v_result;
  end if;

  -- 8. La excepción es por evento: en el otro torneo no vale.
  v_result := plu_private.registration_warmup_access(r_olga_other, now());
  if v_result ->> 'reason' <> 'not_today' then
    raise exception '8: la excepción no cruza eventos: %', v_result;
  end if;

  -- 9. Pía (sin excepción) sigue igual.
  v_result := plu_private.registration_warmup_access(r_pia, now());
  if v_result ->> 'reason' <> 'not_today' then
    raise exception '9: sin excepción no cambia nada: %', v_result;
  end if;

  -- 10. La lista del puesto sin señal: pass + todos los días del torneo en coachingDays.
  v_list := public.staff_get_event_checkin_allowlist('test-warmup-pass');
  select e into v_entry from jsonb_array_elements(v_list -> 'registrations') e
  where e ->> 'registrationId' = r_olga::text;
  if not (v_entry -> 'warmup' ->> 'pass')::boolean
     or v_entry -> 'warmup' -> 'coachingDays' <> jsonb_build_array(v_today, v_today + 1) then
    raise exception '10: la lista trae la excepción: %', v_entry -> 'warmup';
  end if;
  select e into v_entry from jsonb_array_elements(v_list -> 'registrations') e
  where e ->> 'registrationId' = r_pia::text;
  if (v_entry -> 'warmup' ->> 'pass')::boolean or v_entry -> 'warmup' -> 'coachingDays' <> '[]'::jsonb then
    raise exception '10: sin excepción la lista no cambia: %', v_entry -> 'warmup';
  end if;

  -- 11. Una excepción por persona y evento.
  v_failed := false;
  begin
    insert into public.event_warmup_passes (event_id, athlete_id) values (v_event.id, v_olga);
  exception when unique_violation then
    v_failed := true;
  end;
  if not v_failed then raise exception '11: la excepción es única por evento y persona'; end if;

  -- 12. Nadie fuera del servidor la lee.
  if has_table_privilege('anon', 'public.event_warmup_passes', 'select')
     or has_table_privilege('authenticated', 'public.event_warmup_passes', 'select') then
    raise exception '12: anon/authenticated no leen las excepciones';
  end if;

  raise notice 'warmup_pass_flow: 12 escenarios OK';
end
$flow$;

rollback;
