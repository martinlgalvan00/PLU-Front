-- Entrenadores y entrada en calor (20271204100000, 20271206100000, 20280112120000) contra las RPC reales. Corre
-- dentro de una transacción y hace rollback.
--
--   docker cp supabase/tests/competitor_coach_warmup_flow.sql supabase_db_PLU-Front:/tmp/t.sql
--   MSYS_NO_PATHCONV=1 docker exec supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/t.sql
--
-- staff_check_in_registration usa el reloj real: las jornadas se arman
-- alrededor de hoy en Argentina. Marco compite MAÑANA y entrena a Lola, que
-- compite HOY. Nina compite hoy y no entrena a nadie. Ugo no tiene día.
-- Emanuel Castelli entrena pero no está inscripto (hasta el escenario 17).

begin;

do $flow$
declare
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_event public.events;
  v_other_event public.events;
  v_day_today uuid;
  v_day_tomorrow uuid;
  v_marco uuid;
  v_lola uuid;
  v_nina uuid;
  v_ugo uuid;
  v_ext uuid;
  v_ema uuid;
  v_emilia uuid;
  r_marco uuid;
  r_lola uuid;
  r_nina uuid;
  r_ugo uuid;
  r_ext uuid;
  r_ema uuid;
  v_homonym uuid;
  v_result jsonb;
  v_failed boolean;
begin
  insert into public.athletes (full_name, email, document_id) values
    ('Marco Entrenador', 'coach-warmup-marco@example.test', '30999201') returning id into v_marco;
  insert into public.athletes (full_name, email, document_id) values
    ('Lola Atleta', 'coach-warmup-lola@example.test', '30999202') returning id into v_lola;
  insert into public.athletes (full_name, email, document_id) values
    ('Nina Sola', 'coach-warmup-nina@example.test', '30999203') returning id into v_nina;
  insert into public.athletes (full_name, email, document_id) values
    ('Ugo Singrilla', 'coach-warmup-ugo@example.test', '30999204') returning id into v_ugo;
  insert into public.athletes (full_name, email, document_id) values
    ('Otro Evento', 'coach-warmup-ext@example.test', '30999205') returning id into v_ext;
  insert into public.athletes (full_name, email, document_id) values
    ('Emanuel Castelli', 'coach-warmup-ema@example.test', '30999206') returning id into v_ema;
  insert into public.athletes (full_name, email, document_id) values
    ('Emilia Zarzuela', 'coach-warmup-emilia@example.test', '30999207') returning id into v_emilia;

  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, requires_membership)
  values ('test-coach-warmup', 'Evento de prueba', 'Sede', 'CABA', now() - interval '1 hour',
          now() + interval '2 days', true, 'inscripcion_abierta', 'ARS', false)
  returning * into v_event;
  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, requires_membership)
  values ('test-coach-warmup-otro', 'Otro evento', 'Sede', 'CABA', now() - interval '1 hour',
          now() + interval '2 days', true, 'inscripcion_abierta', 'ARS', false)
  returning * into v_other_event;

  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 0, 'Día 1', v_today) returning id into v_day_today;
  insert into public.event_days (event_id, day_index, label, date) values
    (v_event.id, 1, 'Día 2', v_today + 1) returning id into v_day_tomorrow;

  insert into public.event_registrations (event_id, athlete_id, division, category, status, event_day_id)
  values (v_event.id, v_marco, 'Open', 'Raw', 'confirmada', v_day_tomorrow) returning id into r_marco;
  insert into public.event_registrations (event_id, athlete_id, division, category, status, event_day_id)
  values (v_event.id, v_lola, 'Open', 'Raw', 'confirmada', v_day_today) returning id into r_lola;
  insert into public.event_registrations (event_id, athlete_id, division, category, status, event_day_id)
  values (v_event.id, v_nina, 'Open', 'Raw', 'confirmada', v_day_today) returning id into r_nina;
  insert into public.event_registrations (event_id, athlete_id, division, category, status)
  values (v_event.id, v_ugo, 'Open', 'Raw', 'confirmada') returning id into r_ugo;
  insert into public.event_registrations (event_id, athlete_id, division, category, status)
  values (v_other_event.id, v_ext, 'Open', 'Raw', 'confirmada') returning id into r_ext;

  -- 1. Marco entra por la puerta hoy (no compite hoy, pero la inscripción lo deja entrar).
  v_result := public.staff_check_in_registration(r_marco, 'Puerta', 'test', 'gate_tickets');
  if v_result -> 'checkIn' ->> 'access_window_key' <> 'event_day:' || v_today then
    raise exception '1: el ingreso de puerta tiene que usar la clave del día';
  end if;

  -- 2. Sin vínculo validado, Marco no entra a calor hoy. Lo declarado no cuenta.
  perform public.athlete_set_coach(v_lola, v_marco, null);
  v_failed := false;
  begin
    perform public.staff_check_in_registration(r_marco, 'Calentamiento', 'test', 'athletes_coaches');
  exception when sqlstate 'PLU16' then
    v_failed := true;
  end;
  if not v_failed then raise exception '2: lo declarado en el perfil no abre la entrada en calor'; end if;

  -- 3. En el pesaje, el staff valida que el entrenador de Lola es Marco.
  v_result := public.staff_set_registration_coaches(r_lola, array[v_marco], 'weigh_in', 'pesaje');
  if jsonb_array_length(v_result) <> 1 or v_result -> 0 ->> 'coach_name' <> 'Marco Entrenador'
     or v_result -> 0 ->> 'coach_registration_id' <> r_marco::text then
    raise exception '3: el vínculo trae nombre e inscripción del entrenador: %', v_result;
  end if;
  if not exists (select 1 from public.event_registrations where id = r_lola and coaches_confirmed_at is not null) then
    raise exception '3: la pregunta del pesaje queda respondida';
  end if;

  -- 4. Ahora sí: Marco entra a calor hoy porque Lola compite hoy. Puerta y calor no chocan.
  v_result := plu_private.registration_warmup_access(r_marco, now());
  if v_result ->> 'reason' <> 'coach' or not (v_result ->> 'allowed')::boolean then
    raise exception '4: Marco tiene que estar habilitado como entrenador: %', v_result;
  end if;
  if (v_result -> 'coaching' -> 0 ->> 'name') <> 'Lola Atleta' or not (v_result -> 'coaching' -> 0 ->> 'today')::boolean then
    raise exception '4: la tarjeta tiene que decir a quién entrena hoy: %', v_result;
  end if;
  v_result := public.staff_check_in_registration(r_marco, 'Calentamiento', 'test', 'athletes_coaches');
  if v_result -> 'checkIn' ->> 'access_window_key' <> 'warmup:event_day:' || v_today then
    raise exception '4: el ingreso a calor tiene clave propia';
  end if;
  if v_result -> 'warmup' ->> 'reason' <> 'coach' then
    raise exception '4: el ingreso devuelve el motivo';
  end if;

  -- 5. Un segundo ingreso a calor el mismo día se rechaza.
  v_failed := false;
  begin
    perform public.staff_check_in_registration(r_marco, 'Calentamiento', 'test', 'athletes_coaches');
  exception when sqlstate 'PLU06' then
    v_failed := true;
  end;
  if not v_failed then raise exception '5: dos ingresos a calor el mismo día'; end if;

  -- 6. Nina compite hoy: entra a calor aunque ya haya entrado por la puerta.
  perform public.staff_check_in_registration(r_nina, 'Puerta', 'test', 'gate_tickets');
  v_result := public.staff_check_in_registration(r_nina, 'Calentamiento', 'test', 'athletes_coaches');
  if v_result -> 'warmup' ->> 'reason' <> 'competes' then
    raise exception '6: Nina entra a calor porque compite hoy: %', v_result -> 'warmup';
  end if;

  -- 7. Ugo no tiene día asignado: no se lo bloquea y se dice por qué.
  v_result := plu_private.registration_warmup_access(r_ugo, now());
  if v_result ->> 'reason' <> 'no_schedule' or not (v_result ->> 'allowed')::boolean then
    raise exception '7: sin grilla no se bloquea: %', v_result;
  end if;

  -- 8. Mañana Marco compite: entra por ser competidor. Hoy+1 a las 12 (Argentina).
  v_result := plu_private.registration_warmup_access(
    r_marco, ((v_today + 1)::timestamp + interval '12 hours') at time zone 'America/Argentina/Buenos_Aires');
  if v_result ->> 'reason' <> 'competes' then
    raise exception '8: mañana Marco compite: %', v_result;
  end if;

  -- 9. Si Lola se cancela, Marco deja de estar habilitado hoy por ella.
  update public.event_registrations set status = 'cancelada' where id = r_lola;
  v_result := plu_private.registration_warmup_access(r_marco, now());
  if (v_result ->> 'allowed')::boolean then
    raise exception '9: una atleta cancelada no habilita a su entrenador: %', v_result;
  end if;
  update public.event_registrations set status = 'confirmada' where id = r_lola;

  -- 10. Reglas del vínculo: no a sí mismo, persona que exista, hasta 3.
  v_failed := false;
  begin
    perform public.staff_set_registration_coaches(r_lola, array[v_lola], 'weigh_in', 'pesaje');
  exception when sqlstate 'PLU01' then v_failed := true;
  end;
  if not v_failed then raise exception '10: un competidor no es su propio entrenador'; end if;
  v_failed := false;
  begin
    perform public.staff_set_registration_coaches(r_lola, array[gen_random_uuid()], 'weigh_in', 'pesaje');
  exception when sqlstate 'PLU02' then v_failed := true;
  end;
  if not v_failed then raise exception '10: el entrenador tiene que existir en la base'; end if;
  v_failed := false;
  begin
    perform public.staff_set_registration_coaches(r_lola, array[v_marco, v_nina, v_ugo, v_ema], 'weigh_in', 'pesaje');
  exception when sqlstate 'PLU01' then v_failed := true;
  end;
  if not v_failed then raise exception '10: hasta 3 entrenadores'; end if;

  -- 11. Reemplazar la lista: queda Nina, sale Marco. Y queda auditado con lo declarado.
  v_result := public.staff_set_registration_coaches(r_lola, array[v_nina], 'staff', 'admin');
  if jsonb_array_length(v_result) <> 1 or v_result -> 0 ->> 'coach_name' <> 'Nina Sola' then
    raise exception '11: la lista se reemplaza: %', v_result;
  end if;
  if not exists (
    select 1 from public.domain_audit_logs
    where action = 'registration.coaches_set' and entity_id = r_lola::text
      and metadata -> 'after' = to_jsonb(array[v_nina])
      and metadata -> 'declared' ->> 'coachAthleteId' = v_marco::text
  ) then
    raise exception '11: el cambio de entrenadores queda auditado junto a lo declarado';
  end if;

  -- 12. Perfil: persona de la base (nombre de la ficha), texto libre, solo/a, borrar.
  v_result := public.athlete_set_coach(v_lola, v_marco, 'cualquier cosa');
  if v_result ->> 'coach_name' <> 'Marco Entrenador' or v_result ->> 'coach_answered_at' is null then
    raise exception '12: el nombre sale de la ficha y la pregunta queda respondida: %', v_result;
  end if;
  v_result := public.athlete_set_coach(v_lola, null, '  Profe Gómez  ');
  if v_result ->> 'coach_name' <> 'Profe Gómez' or v_result ->> 'coach_athlete_id' is not null then
    raise exception '12: texto libre: %', v_result;
  end if;
  v_result := public.athlete_set_coach(v_lola, null, null, true);
  if not (v_result ->> 'coach_self_coached')::boolean or v_result ->> 'coach_answered_at' is null then
    raise exception '12: "me entreno solo/a" también es respuesta: %', v_result;
  end if;
  v_failed := false;
  begin
    perform public.athlete_set_coach(v_lola, v_marco, null, true);
  exception when sqlstate 'PLU01' then v_failed := true;
  end;
  if not v_failed then raise exception '12: solo/a y un entrenador a la vez no'; end if;
  perform public.athlete_set_coach(v_lola, null, null);
  if exists (
    select 1 from public.athletes
    where id = v_lola and (coach_name is not null or coach_self_coached or coach_answered_at is not null)
  ) then
    raise exception '12: borrar deja la pregunta sin responder';
  end if;
  v_failed := false;
  begin
    perform public.athlete_set_coach(v_lola, v_lola, null);
  exception when sqlstate 'PLU01' then v_failed := true;
  end;
  if not v_failed then raise exception '12: no se puede elegir a sí misma'; end if;

  -- 13. Buscador del perfil: 3 letras mínimo, sin sí misma, sin DNI ni mail, sin tildes.
  -- Sólo aparece quien activó "Soy entrenador/a" (20280112120000): sin el
  -- switch, Marco no sale aunque el nombre coincida.
  v_result := public.athlete_coach_search(v_lola, 'marco entr', 8);
  if jsonb_array_length(v_result) <> 0 then raise exception '13: sin el switch no aparece: %', v_result; end if;
  update public.athletes set is_coach = true where id in (v_marco, v_ema, v_emilia);
  v_result := public.athlete_coach_search(v_lola, 'ma', 8);
  if jsonb_array_length(v_result) <> 0 then raise exception '13: con 2 letras no busca'; end if;
  v_result := public.athlete_coach_search(v_lola, 'marco entr', 8);
  if jsonb_array_length(v_result) < 1 or v_result -> 0 ->> 'full_name' <> 'Marco Entrenador' then
    raise exception '13: encuentra por nombre: %', v_result;
  end if;
  if (v_result -> 0) ? 'document_id' or (v_result -> 0) ? 'email' then
    raise exception '13: el buscador no expone DNI ni mail';
  end if;
  v_result := public.athlete_coach_search(v_lola, 'lola atl', 8);
  if jsonb_array_length(v_result) <> 0 then raise exception '13: no se encuentra a sí misma'; end if;
  v_result := public.athlete_coach_search(v_lola, 'CASTEL', 8);
  if v_result -> 0 ->> 'full_name' <> 'Emanuel Castelli' then
    raise exception '13: busca por cualquier palabra, sin importar mayúsculas: %', v_result;
  end if;

  -- 14. Lo que ya existía sigue igual: sin zona es el ingreso de puerta.
  perform public.staff_check_in_registration(p_registration_id => r_ugo, p_gate => 'Puerta', p_actor => 'test');
  if not exists (
    select 1 from public.check_ins where registration_id = r_ugo and access_window_key = 'event_day:' || v_today
  ) then
    raise exception '14: sin zona sigue siendo el ingreso de puerta';
  end if;

  -- 15. "Emma": por apodo aparece Emanuel, y como muchos lo nombran, antes que Emilia.
  perform public.athlete_set_coach(v_nina, v_ema, null);
  perform public.athlete_set_coach(v_ugo, v_ema, null);
  perform public.athlete_set_coach(v_ext, v_ema, null);
  v_result := public.athlete_coach_search(v_lola, 'emma', 8);
  if not exists (select 1 from jsonb_array_elements(v_result) x where x ->> 'full_name' = 'Emanuel Castelli') then
    raise exception '15: "emma" tiene que encontrar a Emanuel: %', v_result;
  end if;
  if (select ord from jsonb_array_elements(v_result) with ordinality t(x, ord) where x ->> 'full_name' = 'Emanuel Castelli')
     > coalesce((select ord from jsonb_array_elements(v_result) with ordinality t(x, ord) where x ->> 'full_name' = 'Emilia Zarzuela'), 99) then
    raise exception '15: quien más atletas nombran sube: %', v_result;
  end if;
  if (select (x ->> 'coached_count')::int from jsonb_array_elements(v_result) x where x ->> 'full_name' = 'Emanuel Castelli') <> 3 then
    raise exception '15: cuenta a cuántos entrena: %', v_result;
  end if;

  -- 16. Pesaje: Emanuel no está inscripto. Se valida igual, pero no abre nada todavía.
  v_result := public.staff_event_coach_search(v_event.id, r_nina, 'emanuel');
  if v_result -> 0 ->> 'id' <> v_ema::text or v_result -> 0 ->> 'registration_id' is not null then
    raise exception '16: el buscador del pesaje dice que no está inscripto: %', v_result;
  end if;
  v_result := public.staff_set_registration_coaches(r_nina, array[v_ema], 'weigh_in', 'pesaje');
  if v_result -> 0 ->> 'coach_registration_id' is not null then
    raise exception '16: validado sin inscripción: %', v_result;
  end if;

  -- 17. Emanuel se inscribe después: su credencial suma calor el día de Nina, sin recargar nada.
  insert into public.event_registrations (event_id, athlete_id, division, category, status, event_day_id)
  values (v_event.id, v_ema, 'Open', 'Raw', 'confirmada', v_day_tomorrow) returning id into r_ema;
  v_result := plu_private.registration_warmup_access(r_ema, now());
  if v_result ->> 'reason' <> 'coach' or v_result -> 'coaching' -> 0 ->> 'name' <> 'Nina Sola' then
    raise exception '17: inscripto después, entra como entrenador de Nina: %', v_result;
  end if;
  -- El vínculo es de ESTE torneo: en otro evento no habilita nada.
  if exists (
    select 1 from public.event_registration_coaches l
    where l.coach_athlete_id = v_ema and l.event_id = v_other_event.id
  ) then
    raise exception '17: el vínculo no se filtra a otro evento';
  end if;

  -- 18. "Sin entrenador" en el pesaje también es respuesta.
  v_result := public.staff_set_registration_coaches(r_ugo, array[]::uuid[], 'weigh_in', 'pesaje');
  if jsonb_array_length(v_result) <> 0
     or not exists (select 1 from public.event_registrations where id = r_ugo and coaches_confirmed_at is not null) then
    raise exception '18: lista vacía = sin entrenador, respondida';
  end if;

  -- 19. Sugerencias del pesaje: lo que declaró cada uno, por vínculo o por nombre exacto.
  perform public.athlete_set_coach(v_lola, null, 'marco ENTRENADOR');
  v_result := public.staff_event_coach_suggestions(v_event.id);
  if not exists (
    select 1 from jsonb_array_elements(v_result) s
    where s ->> 'registration_id' = r_nina::text and s ->> 'coach_athlete_id' = v_ema::text
      and (s ->> 'coach_linked')::boolean and s ->> 'coach_registration_id' = r_ema::text
  ) then
    raise exception '19: sugerencia por vínculo: %', v_result;
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_result) s
    where s ->> 'registration_id' = r_lola::text and s ->> 'coach_athlete_id' = v_marco::text
      and not (s ->> 'coach_linked')::boolean and s ->> 'coaches_confirmed_at' is not null
  ) then
    raise exception '19: sugerencia por nombre escrito: %', v_result;
  end if;

  -- 20. Comodines de LIKE (20271206100000): "%%%" y "___" no traen a todos.
  if jsonb_array_length(public.athlete_coach_search(v_lola, '%%%', 8)) <> 0
     or jsonb_array_length(public.athlete_coach_search(v_lola, '___', 8)) <> 0 then
    raise exception '20: los comodines se buscan literal: %', public.athlete_coach_search(v_lola, '%%%', 8);
  end if;

  -- 21. Homónimos: con dos "Marco Entrenador" no se propone a ninguno.
  insert into public.athletes (full_name, email, document_id) values
    ('Marco Entrenador', 'coach-warmup-marco2@example.test', '30999208') returning id into v_homonym;
  v_result := public.staff_event_coach_suggestions(v_event.id);
  if exists (
    select 1 from jsonb_array_elements(v_result) s
    where s ->> 'registration_id' = r_lola::text and s ->> 'coach_athlete_id' is not null
  ) then
    raise exception '21: con homónimos no se elige a uno: %', v_result;
  end if;

  -- 22. "Inscripto" es sólo con la inscripción confirmada (la única que abre calor).
  update public.event_registrations set status = 'pagada' where id = r_ema;
  v_result := public.staff_event_coach_search(v_event.id, r_nina, 'emanuel');
  if v_result -> 0 ->> 'registration_id' is not null then
    raise exception '22: pagada sin confirmar no figura como inscripto: %', v_result;
  end if;
  update public.event_registrations set status = 'confirmada' where id = r_ema;
  v_result := public.staff_event_coach_search(v_event.id, r_nina, 'emanuel');
  if v_result -> 0 ->> 'registration_id' <> r_ema::text then
    raise exception '22: confirmada sí figura: %', v_result;
  end if;

  -- 23. El pesaje ve a toda la base (Nina no activó el switch) y marca a los entrenadores.
  v_result := public.staff_event_coach_search(v_event.id, r_lola, 'nina sol');
  if v_result -> 0 ->> 'id' <> v_nina::text or (v_result -> 0 ->> 'is_coach')::boolean then
    raise exception '23: el pesaje encuentra a quien no es entrenador/a: %', v_result;
  end if;
  if (public.staff_event_coach_search(v_event.id, r_nina, 'emanuel') -> 0 ->> 'is_coach')::boolean is not true then
    raise exception '23: el pesaje marca a los entrenadores';
  end if;
  -- Apagarlo saca a la persona del buscador del perfil, sin tocar a quien ya la eligió.
  update public.athletes set is_coach = false where id = v_ema;
  if exists (select 1 from jsonb_array_elements(public.athlete_coach_search(v_lola, 'castel', 8)) x
             where x ->> 'id' = v_ema::text) then
    raise exception '23: apagado, no aparece en el buscador del perfil';
  end if;
  if (select coach_athlete_id from public.athletes where id = v_nina) is distinct from v_ema then
    raise exception '23: apagarlo no borra a quien ya lo eligió';
  end if;

  raise notice 'competitor_coach_warmup_flow: 23 escenarios OK';
end;
$flow$;

rollback;
