-- Código de puerta del atleta (20280112100000) contra la base real del stack
-- local. Corre dentro de una transacción y hace rollback.
--
--   docker cp supabase/tests/athlete_gate_code_flow.sql supabase_db_PLU-Front:/tmp/t.sql
--   MSYS_NO_PATHCONV=1 docker exec supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/t.sql

begin;

do $flow$
declare
  v_athlete public.athletes;
  v_code text;
  v_rotated text;
  v_again text;
  v_failed boolean;
begin
  -- Alta: el atleta nace con su código.
  insert into public.athletes (full_name, email, document_id)
  values ('Atleta Código', 'gate-code-flow@example.test', '30999101')
  returning * into v_athlete;

  select gate_code into v_code from public.athlete_gate_codes where athlete_id = v_athlete.id;
  if v_code is null then
    raise exception 'El alta no asignó código de puerta.';
  end if;
  if v_code !~ '^[A-HJKMNP-Z2-9]{3}-[A-HJKMNP-Z2-9]{3}$' then
    raise exception 'Código fuera del alfabeto: %', v_code;
  end if;

  -- Una edición que no toca el QR no cambia el código.
  update public.athletes set full_name = 'Atleta Código Editada' where id = v_athlete.id;
  select gate_code into v_again from public.athlete_gate_codes where athlete_id = v_athlete.id;
  if v_again is distinct from v_code then
    raise exception 'Editar el perfil rotó el código de puerta.';
  end if;

  -- Rotar el QR rota el código: el viejo deja de abrir.
  perform public.staff_rotate_athlete_credential_token(v_athlete.id, 'test', 'athlete');
  select gate_code into v_rotated from public.athlete_gate_codes where athlete_id = v_athlete.id;
  if v_rotated is null or v_rotated = v_code then
    raise exception 'Rotar el QR no rotó el código de puerta.';
  end if;
  if exists (select 1 from public.athlete_gate_codes where gate_code = v_code) then
    raise exception 'El código viejo sigue apuntando a alguien.';
  end if;

  -- Entradas y atletas comparten el espacio: un código de atleta está "en uso".
  if not plu_private.gate_code_in_use(v_rotated) then
    raise exception 'gate_code_in_use no ve los códigos de atletas.';
  end if;

  -- Formato obligatorio.
  v_failed := false;
  begin
    update public.athlete_gate_codes set gate_code = 'ILO-010' where athlete_id = v_athlete.id;
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'La tabla aceptó un código con I, L, O, 0 o 1.';
  end if;

  -- Ningún cliente lo lee directo.
  if has_table_privilege('authenticated', 'public.athlete_gate_codes', 'select') then
    raise exception 'authenticated puede leer los códigos de puerta.';
  end if;

  -- Borrar al atleta borra su código.
  delete from public.athletes where id = v_athlete.id;
  if exists (select 1 from public.athlete_gate_codes where athlete_id = v_athlete.id) then
    raise exception 'Quedó un código huérfano.';
  end if;

  raise notice 'athlete_gate_code_flow: OK';
end;
$flow$;

rollback;
