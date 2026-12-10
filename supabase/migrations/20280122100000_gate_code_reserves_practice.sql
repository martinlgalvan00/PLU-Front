-- Los códigos de la hoja de práctica quedan reservados.
--
-- La hoja de práctica de Seguridad trae tres códigos para tipear:
-- PRA-ATE, PRA-ENT y PRA-ESP (src/lib/practiceQr.js). Usan el mismo alfabeto
-- que el XXX-XXX real. Si a una entrada o a un atleta le tocaba uno de esos,
-- el puesto lo tomaba como práctica antes de consultar al servidor: no
-- entraba y no dejaba rastro. Es poco probable (3 en ~8,9e8), pero no
-- imposible (auditoría 10/12).
--   * `gate_code_in_use` los da por usados, así que ningún generador los
--     reparte (entradas, reemisión y atletas pasan todos por
--     `new_unique_gate_code`).
--   * Si ya hay alguno asignado, se rota. Nadie lo pudo usar en la puerta: el
--     puesto lo tomaba como práctica.

create or replace function plu_private.gate_code_in_use(p_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_code in ('PRA-ATE', 'PRA-ENT', 'PRA-ESP')
      or exists (select 1 from public.tickets where gate_code = p_code)
      or exists (select 1 from public.athlete_gate_codes where gate_code = p_code);
$$;

revoke all on function plu_private.gate_code_in_use(text) from public, anon, authenticated;

update public.tickets
   set gate_code = plu_private.new_unique_gate_code()
 where gate_code in ('PRA-ATE', 'PRA-ENT', 'PRA-ESP');

update public.athlete_gate_codes
   set gate_code = plu_private.new_unique_gate_code(),
       updated_at = clock_timestamp()
 where gate_code in ('PRA-ATE', 'PRA-ENT', 'PRA-ESP');

do $verification$
begin
  if not plu_private.gate_code_in_use('PRA-ATE')
     or not plu_private.gate_code_in_use('PRA-ENT')
     or not plu_private.gate_code_in_use('PRA-ESP') then
    raise exception 'Los códigos de práctica tienen que quedar reservados.';
  end if;
  if exists (select 1 from public.tickets where gate_code in ('PRA-ATE', 'PRA-ENT', 'PRA-ESP'))
     or exists (select 1 from public.athlete_gate_codes where gate_code in ('PRA-ATE', 'PRA-ENT', 'PRA-ESP')) then
    raise exception 'Quedó una credencial real con un código de práctica.';
  end if;
end
$verification$;
