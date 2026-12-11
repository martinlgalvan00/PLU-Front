-- Reemitir una entrada con rotación revoca también su código dictado
-- (20280116100000). Contra las RPC reales, en una transacción con rollback.
--
--   docker exec -i supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/ticket_reissue_rotates_gate_code.sql

begin;

do $flow$
declare
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_event public.events;
  v_type public.ticket_types;
  v_order uuid;
  v_day uuid;
  v_before public.tickets;
  v_after public.tickets;
  v_kept public.tickets;
  v_resolved uuid;
  v_logged jsonb;
begin
  insert into public.events (slug, title, venue, location, starts_at, ends_at, published, status, currency, rules)
  values ('test-reissue-gate-code', 'Evento de prueba', 'Sede', 'CABA', now() - interval '1 day',
          now() + interval '2 days', true, 'inscripcion_abierta', 'ARS', '{"ticketsEnabled": true}'::jsonb)
  returning * into v_event;
  insert into public.event_days (event_id, day_index, label, date) values (v_event.id, 0, 'Día 1', v_today)
  returning id into v_day;
  insert into public.ticket_types (event_id, name, price, quota, active, qr_validity_mode, access_usage_mode)
  values (v_event.id, 'General', 25000, 50, true, 'event_days', 'once_total') returning * into v_type;
  insert into public.ticket_type_days values (v_type.id, v_day);
  insert into public.ticket_orders (event_id, amount, status) values (v_event.id, 50000, 'aprobado')
  returning id into v_order;
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode)
  values ('TCK-RGC-1', v_order, v_event.id, v_type.id, 'Titular', '30555501', 25000, 'pagada', 'event_days')
  returning * into v_before;

  -- 1. Reemisión con rotación: cambian el QR y el código dictado.
  perform public.staff_reissue_ticket_credential(v_before.id, 'staff:test', true, 'captura filtrada');
  select * into v_after from public.tickets where id = v_before.id;
  if v_after.qr_token = v_before.qr_token then
    raise exception '1. la reemisión con rotación no cambió el QR';
  end if;
  if v_after.gate_code = v_before.gate_code then
    raise exception '1. la reemisión con rotación dejó vivo el código dictado de la captura';
  end if;
  if v_after.gate_code !~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{3}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{3}$' then
    raise exception '1. el código nuevo no respeta el formato: %', v_after.gate_code;
  end if;

  -- 2. El código de la captura ya no apunta a ninguna entrada.
  select qr_token into v_resolved from public.tickets where gate_code = v_before.gate_code;
  if found then raise exception '2. el código viejo sigue resolviendo a una entrada'; end if;

  -- 3. El código nuevo es el mismo derecho de acceso que el QR nuevo: entra una vez.
  select qr_token into v_resolved from public.tickets where gate_code = v_after.gate_code;
  if v_resolved is distinct from v_after.qr_token then
    raise exception '3. el código nuevo no apunta al QR vigente';
  end if;
  perform public.staff_check_in_ticket(v_resolved, 'Puerta', 'staff:test', 'gate_tickets');
  begin
    perform public.staff_check_in_ticket(v_after.qr_token, 'Puerta', 'staff:test', 'gate_tickets');
    raise exception '3. el QR nuevo entró después de usar su código';
  exception when sqlstate 'PLU06' then
    null;
  end;

  -- 4. Ni el código nuevo ni el viejo quedan en la auditoría.
  select metadata into v_logged from public.domain_audit_logs
  where action = 'ticket.credential_reissued' and entity_id = v_before.id::text
  order by created_at desc limit 1;
  if v_logged is null or (v_logged ->> 'gateCodeRotated')::boolean is not true then
    raise exception '4. la auditoría no registra que el código rotó: %', v_logged;
  end if;
  if position(v_before.gate_code in v_logged::text) > 0 or position(v_after.gate_code in v_logged::text) > 0 then
    raise exception '4. la auditoría guardó un código de puerta';
  end if;

  -- 5. Sin rotación (sólo sube la generación del QR firmado) no cambia nada más.
  insert into public.tickets (ticket_code, order_id, event_id, ticket_type_id, attendee_name, attendee_dni,
                              unit_price, status, qr_validity_mode)
  values ('TCK-RGC-2', v_order, v_event.id, v_type.id, 'Otra persona', '30555502', 25000, 'pagada', 'event_days')
  returning * into v_before;
  perform public.staff_reissue_ticket_credential(v_before.id, 'staff:test', false, 'sólo generación');
  select * into v_kept from public.tickets where id = v_before.id;
  if v_kept.qr_token <> v_before.qr_token or v_kept.gate_code <> v_before.gate_code then
    raise exception '5. sin rotación cambiaron el QR o el código';
  end if;
  if v_kept.credential_generation <> v_before.credential_generation + 1 then
    raise exception '5. sin rotación no subió la generación';
  end if;

  raise notice 'OK: reemitir con rotación revoca el QR y el código dictado; sin rotación no los toca.';
end;
$flow$;

rollback;
