-- Libro de auditoría encadenado (tamper-evident) para la puerta y la auditoría.
--
-- Cada ingreso (`check_ins`), cada escaneo (`checkin_scan_events`) y cada
-- asiento de `domain_audit_logs` deja, EN LA MISMA TRANSACCIÓN, una fila en
-- `audit_ledger` con su contenido (`body`) y el sha256 de ese contenido. Esa
-- escritura no toma ningún candado: el ingreso en la puerta no espera a nadie.
--
-- Un sellador (`audit_ledger_seal`) encadena después las filas nuevas en orden:
-- a cada una le asigna `seq` y `chain_hash = sha256(prev:leaf:seq)`. Cada
-- sellado deja un punto de control que el servidor firma con Ed25519
-- (`PLU_SIGNING_KEYS`). Con eso:
--   * cambiar el contenido de una fila rompe su `leaf_hash`;
--   * recalcular los hashes rompe la cadena desde ese punto;
--   * recalcular toda la cadena no coincide con la firma del punto de control,
--     que necesita una clave que no está en la base;
--   * borrar o editar un ingreso deja su propia fila (`op = delete/update`).
--
-- Las filas son inmutables: solo se completan los campos del sellado, una vez.
--
-- APLICAR FUERA DE LA JORNADA DE PUERTA. `create trigger` sobre check_ins,
-- checkin_scan_events y domain_audit_logs toma SHARE ROW EXCLUSIVE hasta el
-- final del archivo: si espera detrás de otra transacción, los ingresos
-- (lock_timeout 3 s en staff_check_in_ticket) fallarían en cola. Con el
-- lock_timeout de abajo la migración aborta sola en vez de bloquear la puerta;
-- se reintenta en otro momento. Aplicar SOLO este archivo (no `db push`, que
-- arrastra las migraciones de puerta pendientes).
--
-- EMERGENCIA: la captura corre en la misma transacción que el ingreso. Si el
-- insert en audit_ledger fallara (permisos, cuota, disco), el ingreso también.
-- Para cortar la captura sin tocar el libro:
--   alter table public.check_ins disable trigger audit_ledger_check_ins;
--   alter table public.checkin_scan_events disable trigger audit_ledger_scan_events;
--   alter table public.domain_audit_logs disable trigger audit_ledger_domain_audit;
-- (lo que entre con los triggers apagados aparece en la traza como "sin sello").

-- local: vale sólo para esta migración (la CLI corre cada archivo en su transacción).
set local lock_timeout = '2s';

create extension if not exists pgcrypto;

create table if not exists public.audit_ledger (
  id bigint generated always as identity primary key,
  source text not null check (source in ('check_in', 'scan', 'audit')),
  op text not null check (op in ('insert', 'update', 'delete')),
  source_id text not null,
  event_id uuid,
  -- El JSON exacto que se hashea. Se guarda como texto para que verificar sea
  -- sha256(body) sin depender de cómo cada lenguaje serializa JSON.
  body text not null,
  leaf_hash text not null,
  recorded_at timestamptz not null default clock_timestamp(),
  seq bigint unique,
  prev_hash text,
  chain_hash text,
  sealed_at timestamptz
);

create index if not exists audit_ledger_unsealed_idx on public.audit_ledger (id) where seq is null;
create index if not exists audit_ledger_event_idx on public.audit_ledger (event_id, source);
create index if not exists audit_ledger_source_idx on public.audit_ledger (source, source_id);

create table if not exists public.audit_ledger_checkpoints (
  seq bigint primary key,
  chain_hash text not null,
  entries integer not null check (entries > 0),
  sealed_at timestamptz not null default now(),
  -- Token Ed25519 del servidor sobre {seq, chainHash, entries, sealedAt}.
  signature_token text,
  signed_at timestamptz
);

alter table public.audit_ledger enable row level security;
alter table public.audit_ledger_checkpoints enable row level security;
revoke all on public.audit_ledger from public, anon, authenticated, service_role;
revoke all on public.audit_ledger_checkpoints from public, anon, authenticated, service_role;
grant select on public.audit_ledger to service_role;
grant select on public.audit_ledger_checkpoints to service_role;

-- ── Inmutabilidad ────────────────────────────────────────────────────────

create or replace function public.audit_ledger_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' or tg_op = 'TRUNCATE' then
    raise exception 'audit_ledger es de solo agregado' using errcode = 'P0001';
  end if;
  -- UPDATE: solo el sellado, una vez, sin tocar el contenido.
  if old.seq is not null
     or new.id is distinct from old.id
     or new.source is distinct from old.source
     or new.op is distinct from old.op
     or new.source_id is distinct from old.source_id
     or new.event_id is distinct from old.event_id
     or new.body is distinct from old.body
     or new.leaf_hash is distinct from old.leaf_hash
     or new.recorded_at is distinct from old.recorded_at
     or new.seq is null
     or new.chain_hash is null then
    raise exception 'audit_ledger: una fila sellada o su contenido no se modifican' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists audit_ledger_guard_update on public.audit_ledger;
create trigger audit_ledger_guard_update
  before update or delete on public.audit_ledger
  for each row execute function public.audit_ledger_guard();

drop trigger if exists audit_ledger_guard_truncate on public.audit_ledger;
create trigger audit_ledger_guard_truncate
  before truncate on public.audit_ledger
  for each statement execute function public.audit_ledger_guard();

create or replace function public.audit_ledger_checkpoint_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' or tg_op = 'TRUNCATE' then
    raise exception 'audit_ledger_checkpoints es de solo agregado' using errcode = 'P0001';
  end if;
  if old.signature_token is not null
     or new.seq is distinct from old.seq
     or new.chain_hash is distinct from old.chain_hash
     or new.entries is distinct from old.entries
     or new.sealed_at is distinct from old.sealed_at then
    raise exception 'audit_ledger_checkpoints: un punto de control firmado no se modifica' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists audit_ledger_checkpoint_guard_update on public.audit_ledger_checkpoints;
create trigger audit_ledger_checkpoint_guard_update
  before update or delete on public.audit_ledger_checkpoints
  for each row execute function public.audit_ledger_checkpoint_guard();

drop trigger if exists audit_ledger_checkpoint_guard_truncate on public.audit_ledger_checkpoints;
create trigger audit_ledger_checkpoint_guard_truncate
  before truncate on public.audit_ledger_checkpoints
  for each statement execute function public.audit_ledger_checkpoint_guard();

-- ── Captura: una fila por cambio, sin candados ───────────────────────────

create or replace function public.audit_ledger_capture()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row jsonb;
  v_body text;
  v_source text := tg_argv[0];
  v_event uuid;
begin
  v_row := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_body := jsonb_build_object(
    'v', 1,
    'source', v_source,
    'op', lower(tg_op),
    'row', v_row
  )::text;
  -- Nunca castear algo que no sea un uuid: un event_id raro no puede hacer
  -- fallar el ingreso ni el asiento que la disparó. (Un error del insert sí
  -- lo haría: ver EMERGENCIA arriba.)
  if (v_row ->> 'event_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_event := (v_row ->> 'event_id')::uuid;
  end if;
  insert into public.audit_ledger (source, op, source_id, event_id, body, leaf_hash)
  values (
    v_source,
    lower(tg_op),
    coalesce(v_row ->> 'id', ''),
    v_event,
    v_body,
    encode(extensions.digest(v_body, 'sha256'), 'hex')
  );
  return null;
end;
$$;

revoke all on function public.audit_ledger_capture() from public, anon, authenticated;

drop trigger if exists audit_ledger_check_ins on public.check_ins;
create trigger audit_ledger_check_ins
  after insert or update or delete on public.check_ins
  for each row execute function public.audit_ledger_capture('check_in');

drop trigger if exists audit_ledger_scan_events on public.checkin_scan_events;
create trigger audit_ledger_scan_events
  after insert or update or delete on public.checkin_scan_events
  for each row execute function public.audit_ledger_capture('scan');

drop trigger if exists audit_ledger_domain_audit on public.domain_audit_logs;
create trigger audit_ledger_domain_audit
  after insert or update or delete on public.domain_audit_logs
  for each row execute function public.audit_ledger_capture('audit');

-- ── Sellado: encadena lo nuevo y deja un punto de control ───────────────

create or replace function public.audit_ledger_seal(p_limit integer default 5000)
returns table (seq bigint, chain_hash text, entries integer)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_seq bigint;
  v_prev text;
  v_hash text;
  v_count integer := 0;
  v_row record;
begin
  -- Un solo sellador a la vez. Las capturas no esperan este candado.
  perform pg_advisory_xact_lock(hashtext('public.audit_ledger_seal'));

  select l.seq, l.chain_hash into v_seq, v_prev
  from public.audit_ledger l
  where l.seq is not null
  order by l.seq desc
  limit 1;
  v_seq := coalesce(v_seq, 0);
  v_prev := coalesce(v_prev, repeat('0', 64));

  for v_row in
    select l.id, l.leaf_hash
    from public.audit_ledger l
    where l.seq is null
    order by l.id
    limit greatest(1, least(coalesce(p_limit, 5000), 50000))
    for update
  loop
    v_seq := v_seq + 1;
    v_hash := encode(extensions.digest(v_prev || ':' || v_row.leaf_hash || ':' || v_seq::text, 'sha256'), 'hex');
    update public.audit_ledger
      set seq = v_seq, prev_hash = v_prev, chain_hash = v_hash, sealed_at = now()
      where id = v_row.id;
    v_prev := v_hash;
    v_count := v_count + 1;
  end loop;

  if v_count > 0 then
    insert into public.audit_ledger_checkpoints (seq, chain_hash, entries)
    values (v_seq, v_prev, v_count);
  end if;

  return query select v_seq, v_prev, v_count;
end;
$$;

-- El servidor firma el punto de control fuera de la base (la clave no vive acá).
create or replace function public.audit_ledger_sign_checkpoint(p_seq bigint, p_token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.audit_ledger_checkpoints
    set signature_token = p_token, signed_at = now()
    where seq = p_seq and signature_token is null;
  return found;
end;
$$;

revoke all on function public.audit_ledger_seal(integer) from public, anon, authenticated;
revoke all on function public.audit_ledger_sign_checkpoint(bigint, text) from public, anon, authenticated;
grant execute on function public.audit_ledger_seal(integer) to service_role;
grant execute on function public.audit_ledger_sign_checkpoint(bigint, text) to service_role;
