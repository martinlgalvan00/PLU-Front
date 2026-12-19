-- Queda una sola firma para cambiar el estado de una inscripción.
--
-- Conviven dos `staff_set_registration_status`. La de cinco argumentos es la
-- que usa el panel: exige canal cuando corresponde y, desde
-- 20261218112138, cierra el cobro de transferencia abierto y sin comprobante.
-- La de cuatro argumentos es la versión anterior. No cierra el cobro, y
-- `service_role` todavía puede ejecutarla. Un llamado sin `p_channel` vuelve
-- a dejar la inscripción cancelada o confirmada con la transferencia abierta.
--
-- El panel manda siempre los cinco argumentos (`p_channel` puede ir nulo).
-- Al retirar la firma vieja, un llamado de cuatro argumentos cae en la
-- vigente, porque `p_channel` tiene default.

drop function if exists public.staff_set_registration_status(uuid, text, text, text);

do $verification$
declare
  v_count int;
  v_def text;
begin
  select count(*) into v_count
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'staff_set_registration_status';

  if v_count <> 1
    or to_regprocedure('public.staff_set_registration_status(uuid, text, text, text, text)') is null
    or to_regprocedure('public.staff_set_registration_status(uuid, text, text, text)') is not null then
    raise exception 'staff_set_registration_status tiene que quedar con una sola firma, la de cinco argumentos.'
      using errcode = 'PLU01';
  end if;

  v_def := pg_get_functiondef('public.staff_set_registration_status(uuid, text, text, text, text)'::regprocedure);
  if position('v_close_order' in v_def) = 0 then
    raise exception 'La firma vigente ya no cierra el cobro vinculado.'
      using errcode = 'PLU01';
  end if;

  if has_function_privilege('anon', 'public.staff_set_registration_status(uuid, text, text, text, text)', 'execute')
    or has_function_privilege('authenticated', 'public.staff_set_registration_status(uuid, text, text, text, text)', 'execute') then
    raise exception 'staff_set_registration_status no puede quedar ejecutable desde el navegador.'
      using errcode = 'PLU01';
  end if;

  if not has_function_privilege('service_role', 'public.staff_set_registration_status(uuid, text, text, text, text)', 'execute') then
    raise exception 'Falta el permiso de service_role sobre staff_set_registration_status.'
      using errcode = 'PLU01';
  end if;
end
$verification$;
