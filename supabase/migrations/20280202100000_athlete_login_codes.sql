-- «Entrar con un código por mail»: login de atleta sin contraseña.
--
-- Aditiva: una tabla y dos funciones nuevas, nada existente cambia.
--
-- Por qué no `athletes.email_otp_*` (20260811120000): esas columnas son del
-- OTP que CONFIRMA la casilla. `store_athlete_email_otp` sólo escribe si el
-- mail todavía no está verificado (la mayoría de las cuentas ya lo está) y
-- `verify_athlete_email_with_otp` marca `email_verified_at` al acertar.
-- Compartirlas haría que pedir un código de ingreso pisara el código de
-- verificación pendiente y que entrar verificara el mail como efecto lateral.
--
-- En la base sólo queda el HMAC del código (server/services/athleteLoginCode.js);
-- el valor crudo viaja en el mail. Una fila por atleta (el último código
-- pedido): pedir otro pisa el anterior, así que la tabla no crece y el canje
-- nunca tiene que elegir entre dos códigos.

create table if not exists public.athlete_login_codes (
  id uuid primary key default gen_random_uuid(),
  athlete_id uuid not null unique references public.athletes (id) on delete cascade,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0 check (attempts >= 0),
  used_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.athlete_login_codes enable row level security;

revoke all on public.athlete_login_codes from public, anon, authenticated;
grant select, insert, update, delete on public.athlete_login_codes to service_role;

comment on table public.athlete_login_codes is
  'Códigos de 6 dígitos para entrar sin contraseña. Sólo el HMAC; un uso, 10 min, intentos acotados.';

/**
 * Emite un código nuevo y pisa el anterior del atleta (deja de servir), con
 * los intentos en cero.
 */
create or replace function public.issue_athlete_login_code(
  p_athlete_id uuid,
  p_code_hash text,
  p_expires_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_athlete_id is null
     or coalesce(trim(p_code_hash), '') = ''
     or p_expires_at is null
     or p_expires_at <= now() then
    return false;
  end if;

  insert into public.athlete_login_codes (athlete_id, code_hash, expires_at)
  values (p_athlete_id, p_code_hash, p_expires_at)
  on conflict (athlete_id) do update
    set code_hash = excluded.code_hash,
        expires_at = excluded.expires_at,
        attempts = 0,
        used_at = null,
        created_at = now();

  return true;
end;
$$;

/**
 * Canjea el código, con la fila bloqueada: dos
 * canjes simultáneos del mismo código no abren dos sesiones (el segundo ve
 * `used`). Un fallo suma un intento; al llegar al máximo el código queda
 * muerto aunque después se acierte.
 *
 * reason: missing | used | expired | locked | mismatch
 */
create or replace function public.consume_athlete_login_code(
  p_athlete_id uuid,
  p_code_hash text,
  p_max_attempts integer default 5
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code public.athlete_login_codes;
  v_max integer := greatest(coalesce(p_max_attempts, 5), 1);
  v_attempts integer;
begin
  if p_athlete_id is null or coalesce(trim(p_code_hash), '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'missing');
  end if;

  select * into v_code
    from public.athlete_login_codes
   where athlete_id = p_athlete_id
   for update;

  if v_code.id is null then
    return jsonb_build_object('ok', false, 'reason', 'missing');
  end if;

  if v_code.used_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'used');
  end if;

  if v_code.expires_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;

  if v_code.attempts >= v_max then
    return jsonb_build_object('ok', false, 'reason', 'locked');
  end if;

  if v_code.code_hash is distinct from p_code_hash then
    v_attempts := v_code.attempts + 1;
    update public.athlete_login_codes
       set attempts = v_attempts
     where id = v_code.id;

    return jsonb_build_object(
      'ok', false,
      'reason', case when v_attempts >= v_max then 'locked' else 'mismatch' end,
      'attemptsLeft', greatest(v_max - v_attempts, 0)
    );
  end if;

  update public.athlete_login_codes
     set used_at = now()
   where id = v_code.id;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.issue_athlete_login_code(uuid, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.issue_athlete_login_code(uuid, text, timestamptz)
  to service_role;

revoke all on function public.consume_athlete_login_code(uuid, text, integer)
  from public, anon, authenticated;
grant execute on function public.consume_athlete_login_code(uuid, text, integer)
  to service_role;
