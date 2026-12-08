-- Código de puerta XXX-XXX para atletas — PLU ARG
--
-- Las entradas tienen `tickets.gate_code` (20270107100000): seis signos que se
-- dictan cuando el QR no se lee, y el puesto de Seguridad los valida. El
-- atleta sólo tenía el número de socio cantado («26 865»), que el puesto no
-- acepta a propósito (decisión de privacidad b1854942: el número es
-- correlativo y deja recorrer el padrón) y que un inscripto sin afiliación ni
-- siquiera tiene.
--
-- Este código es un ALIAS de `athletes.credential_token`, no una credencial
-- nueva: dictarlo resuelve al mismo token y la puerta sigue el mismo camino que
-- el QR (derechos resueltos frescos, misma llave de ingreso). Rotar el QR rota
-- también el código: un código viejo no abre nada.
--
-- Vive en una tabla aparte y no como columna de `athletes`: varias funciones
-- devuelven la fila entera (`to_jsonb(v_athlete)`) a pantallas que no deben ver
-- el secreto. Sólo el servidor (service_role) la lee: el titular lo recibe por
-- `GET /api/athletes/me/door-code`, la puerta lo resuelve detrás del freno de
-- intentos de `doorCodeAttempts`.
--
-- Entradas y atletas comparten el espacio de códigos: un XXX-XXX nunca apunta
-- a dos personas. Los índices únicos son por tabla; el cruce lo garantiza
-- `plu_private.new_unique_gate_code` (31^6 ≈ 887 millones de códigos).

create table if not exists public.athlete_gate_codes (
  athlete_id uuid primary key references public.athletes (id) on delete cascade,
  gate_code text not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint athlete_gate_codes_format
    check (gate_code ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{3}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{3}$')
);

comment on table public.athlete_gate_codes is
  'Código dictable XXX-XXX del atleta. Alias de athletes.credential_token; rota con él. Sólo service_role.';

create unique index if not exists athlete_gate_codes_gate_code_key
  on public.athlete_gate_codes (gate_code);

alter table public.athlete_gate_codes enable row level security;
revoke all on table public.athlete_gate_codes from public, anon, authenticated;
grant select, insert, update, delete on table public.athlete_gate_codes to service_role;

-- ---------------------------------------------------------------------------
-- Generación única entre entradas y atletas
-- ---------------------------------------------------------------------------

create or replace function plu_private.gate_code_in_use(p_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.tickets where gate_code = p_code)
      or exists (select 1 from public.athlete_gate_codes where gate_code = p_code);
$$;

create or replace function plu_private.new_unique_gate_code()
returns text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  candidate text;
  attempts int := 0;
begin
  loop
    candidate := public.generate_ticket_gate_code();
    exit when not plu_private.gate_code_in_use(candidate);
    attempts := attempts + 1;
    if attempts > 8 then
      raise exception 'No se pudo asignar un código de puerta único.' using errcode = 'PLU01';
    end if;
  end loop;
  return candidate;
end;
$$;

revoke all on function plu_private.gate_code_in_use(text) from public, anon, authenticated;
revoke all on function plu_private.new_unique_gate_code() from public, anon, authenticated;

-- Las entradas nuevas también esquivan los códigos de atletas. Security
-- definer como athletes_sync_gate_code: el generador sólo lo ejecuta el dueño,
-- y un INSERT en tickets que no viniera de una RPC del dueño (service_role, un
-- test de integración) fallaría con "permission denied" al llamarlo.
create or replace function public.tickets_assign_gate_code()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.gate_code is not null then
    return new;
  end if;
  new.gate_code := plu_private.new_unique_gate_code();
  return new;
end;
$$;

revoke all on function public.tickets_assign_gate_code() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Alta y rotación
-- ---------------------------------------------------------------------------

create or replace function plu_private.assign_athlete_gate_code(p_athlete_id uuid, p_rotate boolean)
returns text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_code text;
begin
  if not p_rotate then
    select gate_code into v_code from public.athlete_gate_codes where athlete_id = p_athlete_id;
    if v_code is not null then
      return v_code;
    end if;
  end if;
  v_code := plu_private.new_unique_gate_code();
  insert into public.athlete_gate_codes (athlete_id, gate_code)
  values (p_athlete_id, v_code)
  on conflict (athlete_id) do update
    set gate_code = excluded.gate_code,
        updated_at = clock_timestamp();
  return v_code;
end;
$$;

revoke all on function plu_private.assign_athlete_gate_code(uuid, boolean) from public, anon, authenticated;

create or replace function plu_private.athletes_sync_gate_code()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform plu_private.assign_athlete_gate_code(new.id, false);
  elsif new.credential_token is distinct from old.credential_token then
    -- El QR rotó (captura compartida, teléfono perdido): el alias dictado
    -- tiene que dejar de abrir la puerta junto con él.
    perform plu_private.assign_athlete_gate_code(new.id, true);
  end if;
  return new;
end;
$$;

drop trigger if exists athletes_sync_gate_code on public.athletes;
create trigger athletes_sync_gate_code
  after insert or update of credential_token on public.athletes
  for each row
  execute function plu_private.athletes_sync_gate_code();

-- Atletas existentes.
do $$
declare
  v_athlete record;
begin
  for v_athlete in
    select a.id
    from public.athletes a
    where not exists (select 1 from public.athlete_gate_codes g where g.athlete_id = a.id)
  loop
    perform plu_private.assign_athlete_gate_code(v_athlete.id, false);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Verificación
-- ---------------------------------------------------------------------------
do $verify$
begin
  if exists (
    select 1 from public.athletes a
    where not exists (select 1 from public.athlete_gate_codes g where g.athlete_id = a.id)
  ) then
    raise exception 'Quedaron atletas sin código de puerta.';
  end if;
  if exists (
    select 1 from public.athlete_gate_codes g join public.tickets t on t.gate_code = g.gate_code
  ) then
    raise exception 'Un código de atleta coincide con el de una entrada.';
  end if;
  if has_table_privilege('anon', 'public.athlete_gate_codes', 'select')
     or has_table_privilege('authenticated', 'public.athlete_gate_codes', 'select') then
    raise exception 'El código de puerta del atleta no puede ser legible desde el cliente.';
  end if;
end
$verify$;
