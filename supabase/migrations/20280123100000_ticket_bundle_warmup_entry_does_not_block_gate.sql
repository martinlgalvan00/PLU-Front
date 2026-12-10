-- El ENTRENADOR que entró primero a la entrada en calor ya no frena a su
-- Espectador en la puerta general (decisión del usuario, 10/12/2026).
--
-- Desde 20280115 un juego (Espectador + ENTRENADOR) era UNA persona en la
-- puerta general: si CUALQUIER credencial del juego ya había entrado en la
-- jornada, otra no pasaba por la general (PLU06). Eso incluía al ENTRENADOR
-- que entró a la entrada en calor, así que si el entrenador llegaba primero
-- al calor, su Espectador rebotaba después en la puerta.
--
-- Ahora sólo cuenta el ingreso de otra credencial del juego que ABRE la
-- puerta general. check_ins no guarda por qué zona se entró, así que se mira
-- lo que la credencial habilita:
--   - Pitbull: el ENTRENADOR abre sólo athletes_coaches → su ingreso al calor
--     no frena al Espectador. El Espectador entra igual una sola vez por día.
--   - Un juego con dos QRs de puerta general sigue siendo una persona en la
--     general (el segundo QR no deja pasar a otro). Si una de esas credenciales
--     entró por el calor, cuenta igual: sin la zona del ingreso no se puede
--     distinguir y se elige el lado seguro.
--
-- No cambia nada más: el día del pase de 1 día se sigue trabando para todo el
-- juego con el primer ingreso (lock_ticket_bundle_entry_day, 20271203), así
-- que el Espectador y el ENTRENADOR nunca quedan en días distintos.
-- Misma firma: staff_check_in_ticket, staff_force_check_in_ticket y la vista
-- previa del puesto (stationPreviewVerdict.js) la leen igual.

create or replace function plu_private.ticket_bundle_sibling_entry(p_ticket_id uuid, p_window_key text)
returns table(scanned_at timestamptz, gate text, credential_label text)
language sql
stable
security definer
set search_path = public
as $$
  select c.scanned_at, c.gate, s.credential_label
  from public.tickets t
  join public.tickets s
    on t.bundle_id is not null
   and s.bundle_id = t.bundle_id
   and s.ticket_type_id = t.ticket_type_id
   and s.id <> t.id
   -- 10/12: sólo una credencial que abre la puerta general cuenta como que la
   -- persona ya pasó por ahí.
   and 'gate_tickets' = any(coalesce(s.credential_scopes, array['gate_tickets']))
  join public.check_ins c
    on c.ticket_id = s.id
   and c.access_window_key = p_window_key
  where t.id = p_ticket_id
  order by c.scanned_at
  limit 1
$$;

revoke all on function plu_private.ticket_bundle_sibling_entry(uuid, text) from public, anon, authenticated;

do $guard$
begin
  if position('gate_tickets' in pg_get_functiondef('plu_private.ticket_bundle_sibling_entry(uuid, text)'::regprocedure)) = 0 then
    raise exception 'ticket_bundle_sibling_entry no filtra por credenciales de puerta general.';
  end if;
  if has_function_privilege('anon', 'plu_private.ticket_bundle_sibling_entry(uuid, text)', 'execute')
     or has_function_privilege('authenticated', 'plu_private.ticket_bundle_sibling_entry(uuid, text)', 'execute') then
    raise exception 'ticket_bundle_sibling_entry no puede ser ejecutable por anon/authenticated.';
  end if;
end;
$guard$;
