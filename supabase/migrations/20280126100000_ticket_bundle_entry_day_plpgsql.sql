-- La lista de puerta y la de entradas tardaban 250–530 ms en la base real
-- (11/12, víspera del Pitbull), y cada escáner del panel las vuelve a bajar
-- cuando una entrada se activa. Casi todo ese tiempo era
-- `ticket_bundle_entry_day`: una función SQL con SECURITY DEFINER y
-- `set search_path` no se puede integrar en la consulta que la llama, y
-- Postgres 17 vuelve a planificar su cuerpo en CADA llamada (una por entrada
-- del juego de "primer día"). Medido en la base real con las 269 entradas de
-- ese tipo: 214 ms con la función contra 15,6 ms con la misma consulta.
--
-- En plpgsql el plan queda guardado por sesión: misma firma, mismo resultado,
-- mismos permisos (SECURITY DEFINER, search_path, STABLE). Solo cambia el
-- lenguaje del cuerpo; quienes la llaman no se tocan.

create or replace function plu_private.ticket_bundle_entry_day(p_ticket_id uuid)
returns table(activated_at timestamptz, chosen_event_day_id uuid)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  return query
  select
    min(s.access_activated_at),
    (array_agg(s.chosen_event_day_id order by s.is_primary_credential desc, s.created_at, s.id)
      filter (where s.chosen_event_day_id is not null))[1]
  from public.tickets t
  join public.tickets s
    on s.id = t.id
    or (t.bundle_id is not null and s.bundle_id = t.bundle_id and s.ticket_type_id = t.ticket_type_id)
  where t.id = p_ticket_id;
end;
$$;

-- `create or replace` conserva los permisos; se repiten igual que en
-- 20271203100000 para que el archivo se lea solo.
revoke all on function plu_private.ticket_bundle_entry_day(uuid) from public, anon, authenticated;
