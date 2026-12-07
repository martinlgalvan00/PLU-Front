-- Las cortesías (lista de invitados) siguen la misma regla que la venta de
-- entradas desde 20261218100000: cerrar la inscripción de atletas
-- (`events.status = 'cerrado'`) no frena las entradas; sólo un evento
-- `finalizado` es terminal.
--
-- `staff_issue_guest_tickets` (20271124100000) copió la guarda vieja
-- `status in ('cerrado', 'finalizado')`: con la inscripción de Pitbull cerrada,
-- el panel no podía emitir ni una cortesía ni una entrada de prueba a días del
-- torneo, mientras la venta (online y de mostrador) seguía abierta.
--
-- Se reescribe sólo esa línea sobre la definición vigente (no se pisa nada de
-- lo que migraciones posteriores le hayan cambiado a la función).

do $migration$
declare
  v_function_definition text;
  v_updated_definition text;
begin
  select pg_get_functiondef(
    'public.staff_issue_guest_tickets(text,uuid,jsonb,text,text)'::regprocedure
  )
  into v_function_definition;

  if v_function_definition is null then
    raise exception 'No existe staff_issue_guest_tickets; no se puede actualizar la regla de estados.'
      using errcode = 'PLU01';
  end if;

  v_updated_definition := replace(
    v_function_definition,
    'if v_event.status in (''cerrado'', ''finalizado'') then',
    'if v_event.status = ''finalizado'' then'
  );

  -- Idempotente: si ya estaba aplicada, no hay nada que reemplazar.
  if v_updated_definition <> v_function_definition then
    execute v_updated_definition;
  elsif position('v_event.status = ''finalizado''' in v_function_definition) = 0 then
    raise exception 'staff_issue_guest_tickets no contiene la regla esperada para el estado cerrado.'
      using errcode = 'PLU01';
  end if;
end
$migration$;

do $verification$
declare
  v_function_definition text;
begin
  select pg_get_functiondef(
    'public.staff_issue_guest_tickets(text,uuid,jsonb,text,text)'::regprocedure
  )
  into v_function_definition;

  if position('v_event.status in (''cerrado'', ''finalizado'')' in v_function_definition) > 0
     or position('v_event.status = ''finalizado''' in v_function_definition) = 0 then
    raise exception 'La regla de estados de staff_issue_guest_tickets no quedó aplicada.'
      using errcode = 'PLU01';
  end if;
end
$verification$;
