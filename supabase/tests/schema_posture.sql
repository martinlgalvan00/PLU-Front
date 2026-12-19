-- Postura de seguridad de la base, verificada contra el catalogo real.
--
-- Los tests estaticos (tests/infra.databaseSchema.test.js) leen el SQL del
-- repositorio: prueban lo que las migraciones *dicen*. Este archivo pregunta
-- por lo que la base *tiene*, que no es lo mismo en cuanto una migracion se
-- aplica a medias, alguien toca un privilegio desde el panel de Supabase o el
-- repositorio queda atrasado respecto del entorno hosteado.
--
-- Es de solo lectura: no inserta, no modifica y termina en rollback. Cualquier
-- desvio aborta con el detalle de que objeto lo provoca.

begin;

do $posture$
declare
  v_offenders text;
  v_count int;
begin
  -- -----------------------------------------------------------------------
  -- 1. RLS activo en todas las tablas de `public`
  -- -----------------------------------------------------------------------
  -- Con el GRANT base ya revocado (20260818120000) RLS es la segunda capa,
  -- pero sigue siendo la unica que limita fila por fila lo que ve service_role
  -- delegado y cualquier rol futuro.
  select string_agg(c.relname, ', ' order by c.relname), count(*)
  into v_offenders, v_count
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind = 'r'
    and not c.relrowsecurity;

  if v_count > 0 then
    raise exception 'Tablas de public sin RLS: %', v_offenders using errcode = 'PLU01';
  end if;

  -- -----------------------------------------------------------------------
  -- 2. El navegador no puede escribir ninguna tabla
  -- -----------------------------------------------------------------------
  -- La clave `anon` viaja en el bundle del frontend y `authenticated` la
  -- obtiene cualquiera que se registre. Ninguno de los dos tiene por que poder
  -- insertar, actualizar o borrar: todo pasa por Express con service_role.
  select string_agg(distinct format('%s(%s a %s)', table_name, privilege_type, grantee), ', '), count(*)
  into v_offenders, v_count
  from information_schema.role_table_grants
  where table_schema = 'public'
    and grantee in ('anon', 'authenticated')
    and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE');

  if v_count > 0 then
    raise exception 'Escritura abierta al navegador: %', v_offenders using errcode = 'PLU01';
  end if;

  -- -----------------------------------------------------------------------
  -- 3. Las RPC que mueven plata solo las ejecuta el backend
  -- -----------------------------------------------------------------------
  select string_agg(p.proname, ', '), count(*)
  into v_offenders, v_count
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and (
      p.proname like 'staff\_%'
      or p.proname in (
        'apply_mercado_pago_payment',
        'apply_ticket_mercado_pago_payment',
        'apply_subscription_payment'
      )
    )
    and (
      has_function_privilege('anon', p.oid, 'EXECUTE')
      or has_function_privilege('authenticated', p.oid, 'EXECUTE')
    );

  if v_count > 0 then
    raise exception 'Funciones de staff/cobro ejecutables desde el navegador: %', v_offenders
      using errcode = 'PLU01';
  end if;

  -- -----------------------------------------------------------------------
  -- 4. Toda funcion SECURITY DEFINER fija su search_path
  -- -----------------------------------------------------------------------
  -- Sin esto, una definer resuelve nombres con el path de quien la llama: un
  -- objeto homonimo en otro schema desvia lo que se ejecuta con privilegios de
  -- owner. Se verifica sobre el catalogo porque una funcion puede haber quedado
  -- en la base desde antes de que la regla existiera.
  select string_agg(p.proname, ', ' order by p.proname), count(*)
  into v_offenders, v_count
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'plu_private')
    and p.prosecdef
    and not exists (
      select 1 from unnest(coalesce(p.proconfig, array[]::text[])) as config
      where config like 'search_path=%'
    );

  if v_count > 0 then
    raise exception 'Funciones SECURITY DEFINER sin search_path: %', v_offenders
      using errcode = 'PLU01';
  end if;

  -- -----------------------------------------------------------------------
  -- 5. Ninguna vista de public es actualizable por el navegador
  -- -----------------------------------------------------------------------
  -- `public_events_view` fue exactamente este agujero: vista simple, definer
  -- por omision y por lo tanto auto-actualizable, salteando el RLS de `events`.
  select string_agg(table_name, ', '), count(*)
  into v_offenders, v_count
  from information_schema.views v
  where v.table_schema = 'public'
    and v.is_updatable = 'YES'
    and exists (
      select 1 from information_schema.role_table_grants g
      where g.table_schema = 'public'
        and g.table_name = v.table_name
        and g.grantee in ('anon', 'authenticated')
        and g.privilege_type in ('INSERT', 'UPDATE', 'DELETE')
    );

  if v_count > 0 then
    raise exception 'Vistas actualizables expuestas al navegador: %', v_offenders
      using errcode = 'PLU01';
  end if;

  -- -----------------------------------------------------------------------
  -- 6. Las piezas del cobro siguen existiendo
  -- -----------------------------------------------------------------------
  -- Una migracion aplicada a medias deja el esquema respondiendo pero sin la
  -- funcion que acredita: se descubre cuando un socio paga y no le figura.
  foreach v_offenders in array array[
    'public.apply_mercado_pago_payment(uuid, text, text, integer, text, text, text, jsonb)',
    'public.apply_ticket_mercado_pago_payment(uuid, text, text, integer, text, text, text, jsonb)',
    'public.apply_subscription_payment(text, text, text, integer, text, text, text, jsonb)',
    'public.staff_force_settle_payment_order(uuid, text, text, text)',
    'public.staff_set_registration_status(uuid, text, text, text, text)',
    'public.claim_payment_integration_event(uuid, boolean)',
    'public.complete_payment_integration_event(uuid, boolean, jsonb, text)',
    'public.claim_due_payment_integration_events(integer)',
    'public.claim_embedded_payment_reconciliations(integer)',
    'public.get_payment_operations_summary()',
    'public.get_payment_system_health()'
  ] loop
    if to_regprocedure(v_offenders) is null then
      raise exception 'Falta la funcion de cobro %', v_offenders using errcode = 'PLU02';
    end if;
  end loop;

  -- La firma de cuatro argumentos no cierra el cobro vinculado. Si vuelve a
  -- existir, un llamado sin canal puede cancelar la inscripción y dejar la
  -- transferencia abierta.
  select count(*) into v_count
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'staff_set_registration_status';

  if v_count <> 1
    or to_regprocedure('public.staff_set_registration_status(uuid, text, text, text)') is not null then
    raise exception 'staff_set_registration_status debe tener una sola firma, la de cinco argumentos. Hay %.',
      v_count
      using errcode = 'PLU01';
  end if;

  -- Un overload viejo del combo checkout (p_order_amount) deja a plpgsql_check
  -- apuntando a configure_atomic_checkout_pricing de 4 argumentos, que ya no
  -- existe. Tiene que quedar una sola firma, la de 12 argumentos: la que suma
  -- p_currency para el canal wise_transfer (20260827120000).
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text), count(*)
  into v_offenders, v_count
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'create_membership_registration_combo_checkout';

  if v_count <> 1
    or to_regprocedure(
      'public.create_membership_registration_combo_checkout(uuid,text,text,text,numeric,text,text,numeric,numeric,text,text,text)'
    ) is null then
    raise exception
      'create_membership_registration_combo_checkout debe tener una sola firma vigente (12 argumentos). Hay %: %.',
      v_count, coalesce(v_offenders, '(ninguna)')
      using errcode = 'PLU01';
  end if;

  -- -----------------------------------------------------------------------
  -- 7. La bitacora de cobros es append-only
  -- -----------------------------------------------------------------------
  -- `operational_event_logs` es la prueba de que paso con cada pago. Si alguien
  -- puede editarla o borrarla, deja de servir para reconstruir un reclamo.
  select count(*) into v_count
  from information_schema.role_table_grants
  where table_schema = 'public'
    and table_name = 'operational_event_logs'
    and grantee in ('anon', 'authenticated')
    and privilege_type in ('UPDATE', 'DELETE');

  if v_count > 0 then
    raise exception 'La bitacora operativa admite edicion desde el navegador.' using errcode = 'PLU01';
  end if;

  -- 8. Credenciales, sesiones del evento y ofertas pasan por Express.
  foreach v_offenders in array array[
    'public.get_ticket_by_qr_token(uuid)',
    'plu_private.get_ticket_by_qr_token(uuid)',
    'public.is_athlete_portrait_public(text)',
    'public.count_athlete_photos()',
    'public.broadcast_event_checkin_change()'
  ] loop
    if has_function_privilege('anon', v_offenders, 'EXECUTE')
      or has_function_privilege('authenticated', v_offenders, 'EXECUTE') then
      raise exception 'Funcion interna ejecutable desde el navegador: %', v_offenders
        using errcode = 'PLU01';
    end if;
  end loop;

  if not has_function_privilege('service_role', 'public.get_ticket_by_qr_token(uuid)', 'EXECUTE')
    or not has_function_privilege('service_role', 'plu_private.get_ticket_by_qr_token(uuid)', 'EXECUTE')
    or not has_function_privilege('service_role', 'public.is_athlete_portrait_public(text)', 'EXECUTE') then
    raise exception 'Faltan permisos de ejecucion para el backend.' using errcode = 'PLU01';
  end if;

  foreach v_offenders in array array[
    'public.public_events_view', 'public.event_sessions', 'public.event_combo_offers'
  ] loop
    if has_any_column_privilege('anon', v_offenders, 'SELECT')
      or has_any_column_privilege('authenticated', v_offenders, 'SELECT') then
      raise exception 'Relacion interna legible desde el navegador: %', v_offenders
        using errcode = 'PLU01';
    end if;
  end loop;

  select string_agg(a.attname, ', ' order by a.attname)
  into v_offenders
  from pg_attribute a
  where a.attrelid = 'public.events'::regclass
    and a.attnum > 0
    and not a.attisdropped
    and a.attname not in ('id', 'organization_id', 'published')
    and (
      has_column_privilege('anon', a.attrelid, a.attnum, 'SELECT')
      or has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT')
    );
  if v_offenders is not null then
    raise exception 'Columnas internas de events legibles desde el navegador: %', v_offenders
      using errcode = 'PLU01';
  end if;

  raise notice 'Postura de esquema verificada: RLS, privilegios, definer, vistas y RPC de cobro.';
end;
$posture$;

rollback;
