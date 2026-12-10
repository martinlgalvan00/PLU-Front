-- Los códigos de práctica (PRA-ATE, PRA-ENT, PRA-ESP) quedan reservados y
-- una entrada que tuviera uno se rota (20280122100000). Transacción con
-- rollback.
--
--   docker exec -i supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/gate_code_reserves_practice.sql

begin;

do $flow$
declare
  v_code text;
begin
  foreach v_code in array array['PRA-ATE', 'PRA-ENT', 'PRA-ESP'] loop
    if not plu_private.gate_code_in_use(v_code) then
      raise exception 'FALLO: % no está reservado', v_code;
    end if;
  end loop;
  if plu_private.gate_code_in_use('ZZZ-ZZZ') and not exists (
    select 1 from public.tickets where gate_code = 'ZZZ-ZZZ'
    union all select 1 from public.athlete_gate_codes where gate_code = 'ZZZ-ZZZ'
  ) then
    raise exception 'FALLO: un código libre figura como usado';
  end if;
end $flow$;

rollback;
