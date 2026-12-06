-- =============================================================================
-- Motor de acreditación: operaciones idempotentes de ingreso (fase 03).
--
-- Todo aditivo. Las RPC de ingreso existentes (staff_check_in_ticket,
-- staff_check_in_registration, staff_force_check_in_ticket) NO cambian: el
-- motor las envuelve. Un cliente sin Idempotency-Key sigue por el camino de
-- siempre; con la variable ACCREDITATION_ENGINE=off el servidor no usa esto.
--
--   1. checkin_operations: registro durable de cada intento de acreditación
--      con clave de idempotencia (evento, operador, dispositivo, clave). Guarda
--      el veredicto y el ingreso, sin PII (ni nombre, ni DNI, ni el token).
--   2. staff_accredit: una transacción corta que reserva la clave, corre la
--      RPC de ingreso en un subbloque, traduce el rechazo de negocio a un
--      veredicto canónico y lo guarda junto con el ingreso. O se commitea todo
--      (ingreso + auditoría + operación + aviso realtime) o nada.
--   3. staff_get_checkin_operation: el resultado de una operación por su clave.
--   4. staff_purge_checkin_operations: retención.
--   5. check_ins: service_role pierde INSERT y UPDATE directos. Todo ingreso
--      pasa por las funciones SECURITY DEFINER; el índice único
--      (ticket_id/registration_id, access_window_key) sigue siendo la garantía
--      final aunque una función tenga un bug.
--
-- Invariantes y tests: docs/ACCREDITATION_ENGINE.md.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Registro de operaciones
-- ---------------------------------------------------------------------------
create table if not exists public.checkin_operations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  actor_id text not null,
  device_id text not null default '',
  idempotency_key text not null,
  request_hash text not null,
  kind text not null,
  status text not null default 'processing',
  outcome text,
  error_code text,
  ticket_id uuid,
  registration_id uuid,
  check_in_id uuid,
  response jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint checkin_operations_key_format
    check (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
  constraint checkin_operations_actor_present
    check (char_length(actor_id) between 1 and 200),
  constraint checkin_operations_device_length
    check (char_length(device_id) <= 200),
  constraint checkin_operations_hash_format
    check (request_hash ~ '^[0-9a-f]{64}$'),
  constraint checkin_operations_kind
    check (kind in ('ticket', 'registration')),
  constraint checkin_operations_status
    check (status in ('processing', 'completed')),
  -- Una operación completa tiene veredicto; un ACCEPTED tiene su ingreso.
  constraint checkin_operations_outcome
    check (
      (status = 'processing' and outcome is null)
      or (
        status = 'completed'
        and outcome in (
          'ACCEPTED', 'ALREADY_CHECKED_IN', 'INVALID_TICKET', 'WRONG_EVENT',
          'REVOKED', 'CANCELLED', 'NOT_ELIGIBLE', 'WRONG_GATE'
        )
        and completed_at is not null
        and (outcome <> 'ACCEPTED' or check_in_id is not null)
      )
    ),
  constraint checkin_operations_scope_key
    unique (event_id, actor_id, device_id, idempotency_key)
);

comment on table public.checkin_operations is
  'IdempotencyRecord del motor de acreditación (fase 03). Una fila por clave '
  '(evento, operador, dispositivo). Sin PII. Ver docs/ACCREDITATION_ENGINE.md.';

create index if not exists checkin_operations_created_at_idx
  on public.checkin_operations (created_at);
create index if not exists checkin_operations_check_in_idx
  on public.checkin_operations (check_in_id) where check_in_id is not null;

alter table public.checkin_operations enable row level security;
revoke all on table public.checkin_operations from public, anon, authenticated;
-- El servidor sólo lee: escribe a través de staff_accredit.
revoke all on table public.checkin_operations from service_role;
grant select on table public.checkin_operations to service_role;

-- Una operación completa no se reescribe: el resultado guardado es el que se
-- repite ante un reintento, aunque una función futura intente pisarlo.
create or replace function plu_private.checkin_operations_freeze()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.status = 'completed' then
    raise exception 'Una operación de acreditación completa no se modifica.' using errcode = 'PLU01';
  end if;
  return new;
end;
$$;

drop trigger if exists checkin_operations_freeze on public.checkin_operations;
create trigger checkin_operations_freeze
  before update on public.checkin_operations
  for each row execute function plu_private.checkin_operations_freeze();

-- ---------------------------------------------------------------------------
-- 2. staff_accredit
-- ---------------------------------------------------------------------------
-- Transacción (READ COMMITTED, la de PostgREST):
--   a. reserva la clave con INSERT ... ON CONFLICT DO NOTHING. Si otra
--      transacción tiene la misma clave en vuelo, este INSERT espera su commit
--      (o su rollback) en el índice único; si la espera supera lock_timeout,
--      la respuesta es OPERATION_PENDING sin escribir nada.
--   b. si la clave ya existía y está completa: mismo hash => se repite el
--      resultado guardado (replayed); otro hash => IDEMPOTENCY_CONFLICT.
--   c. si la clave es nueva: la RPC de ingreso corre en un subbloque. Un
--      rechazo de negocio deshace sólo ese subbloque (ingreso, auditoría y
--      aviso realtime incluidos) y queda guardado como veredicto. Un error
--      técnico no se atrapa: se deshace TODO, también la clave, y el cliente
--      reintenta con la misma clave.
--   d. después de la RPC se verifica, con la fila todavía bloqueada, que la
--      credencial sea del evento del operador y que el token y la generación
--      del QR sigan siendo los que se escanearon (una reemisión concurrente
--      gana: el ingreso se deshace y sale REVOKED).
create or replace function public.staff_accredit(
  p_event_id uuid,
  p_actor_id text,
  p_device_id text,
  p_idempotency_key text,
  p_kind text,
  p_qr_token uuid default null,
  p_registration_id uuid default null,
  p_gate text default null,
  p_actor_label text default null,
  p_zone_scope text default null,
  p_force text default null,
  p_reason text default null,
  p_expected_generation integer default null,
  p_fingerprint jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
set lock_timeout = '3s'
as $$
declare
  v_device text := left(coalesce(btrim(p_device_id), ''), 200);
  v_hash text;
  v_operation public.checkin_operations;
  v_result jsonb;
  v_outcome text;
  v_code text;
  v_message text;
  v_status text;
  v_ticket jsonb;
  v_registration jsonb;
  v_check_in jsonb;
  v_response jsonb;
begin
  if p_event_id is null or coalesce(btrim(p_actor_id), '') = '' then
    raise exception 'Falta el evento o el operador de la acreditación.' using errcode = 'PLU01';
  end if;
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$' then
    raise exception 'La clave de idempotencia es inválida.' using errcode = 'PLU01';
  end if;
  if p_kind = 'ticket' then
    if p_qr_token is null or p_registration_id is not null then
      raise exception 'Una acreditación de entrada lleva sólo el token.' using errcode = 'PLU01';
    end if;
  elsif p_kind = 'registration' then
    if p_registration_id is null or p_qr_token is not null or p_force is not null then
      raise exception 'Una acreditación de atleta lleva sólo la inscripción.' using errcode = 'PLU01';
    end if;
  else
    raise exception 'Tipo de acreditación inválido.' using errcode = 'PLU01';
  end if;

  -- Huella del pedido: todo lo que cambia el resultado. El token entra sólo
  -- dentro del hash (sha256 de una credencial aleatoria no la expone).
  v_hash := encode(sha256(convert_to(jsonb_build_object(
    'kind', p_kind,
    'qrToken', p_qr_token,
    'registrationId', p_registration_id,
    'gate', nullif(btrim(coalesce(p_gate, '')), ''),
    'zoneScope', p_zone_scope,
    'force', p_force,
    'reason', nullif(btrim(coalesce(p_reason, '')), ''),
    'generation', p_expected_generation,
    'extra', coalesce(p_fingerprint, '{}'::jsonb)
  )::text, 'UTF8')), 'hex');

  -- a. Reservar la clave.
  begin
    insert into public.checkin_operations(
      event_id, actor_id, device_id, idempotency_key, request_hash, kind
    )
    values (p_event_id, left(btrim(p_actor_id), 200), v_device, p_idempotency_key, v_hash, p_kind)
    on conflict on constraint checkin_operations_scope_key do nothing
    returning * into v_operation;
  exception when lock_not_available then
    return jsonb_build_object(
      'outcome', 'OPERATION_PENDING',
      'idempotencyKey', p_idempotency_key,
      'replayed', false
    );
  end;

  -- b. La clave ya existía (commiteada).
  if v_operation.id is null then
    select * into v_operation
    from public.checkin_operations
    where event_id = p_event_id
      and actor_id = left(btrim(p_actor_id), 200)
      and device_id = v_device
      and idempotency_key = p_idempotency_key;
    if v_operation.id is null then
      -- Se purgó entre el conflicto y la lectura: tratarlo como transitorio.
      raise exception 'La operación cambió durante la consulta.' using errcode = '40001';
    end if;
    if v_operation.request_hash <> v_hash then
      return jsonb_build_object(
        'outcome', 'IDEMPOTENCY_CONFLICT',
        'idempotencyKey', p_idempotency_key,
        'operationId', v_operation.id,
        'replayed', false
      );
    end if;
    return v_operation.response || jsonb_build_object(
      'operationId', v_operation.id,
      'idempotencyKey', p_idempotency_key,
      'outcome', v_operation.outcome,
      'errorCode', v_operation.error_code,
      'replayed', true,
      'completedAt', v_operation.completed_at
    );
  end if;

  -- c. Clave nueva: la RPC de ingreso en un subbloque.
  begin
    -- Otro evento se rechaza antes de mirar su estado: un operador no tiene
    -- que saber si una credencial ajena está usada, cancelada o vencida. El
    -- evento de una entrada o inscripción no cambia; igual se vuelve a
    -- verificar abajo, con la fila bloqueada.
    if p_kind = 'ticket' and exists (
      select 1 from public.tickets where qr_token = p_qr_token and event_id <> p_event_id
    ) then
      raise exception 'La credencial es de otro evento.' using errcode = 'PLUE1';
    end if;
    if p_kind = 'registration' and exists (
      select 1 from public.event_registrations where id = p_registration_id and event_id <> p_event_id
    ) then
      raise exception 'La credencial es de otro evento.' using errcode = 'PLUE1';
    end if;
    if p_kind = 'ticket' then
      if p_force is not null then
        v_result := public.staff_force_check_in_ticket(
          p_qr_token, p_gate, p_actor_label, p_zone_scope, p_force, p_reason);
      else
        v_result := public.staff_check_in_ticket(p_qr_token, p_gate, p_actor_label, p_zone_scope);
      end if;
      v_ticket := v_result -> 'ticket';
      -- d. Verificaciones con la fila bloqueada.
      if (v_ticket ->> 'event_id')::uuid is distinct from p_event_id then
        raise exception 'La credencial es de otro evento.' using errcode = 'PLUE1';
      end if;
      if (v_ticket ->> 'qr_token')::uuid is distinct from p_qr_token then
        raise exception 'La credencial se reemitió.' using errcode = 'PLUE2';
      end if;
      if p_expected_generation is not null
        and coalesce((v_ticket ->> 'credential_generation')::integer, 0) <> p_expected_generation then
        raise exception 'La credencial se reemitió.' using errcode = 'PLUE2';
      end if;
    else
      v_result := public.staff_check_in_registration(
        p_registration_id, p_gate, p_actor_label, p_zone_scope);
      v_registration := v_result -> 'registration';
      if (v_registration ->> 'event_id')::uuid is distinct from p_event_id then
        raise exception 'La credencial es de otro evento.' using errcode = 'PLUE1';
      end if;
    end if;
    v_outcome := 'ACCEPTED';
    v_check_in := v_result -> 'checkIn';
  exception
    when sqlstate 'PLU02' or sqlstate 'PLU05' or sqlstate 'PLU06' or sqlstate 'PLU14'
      or sqlstate 'PLU15' or sqlstate 'PLU16' or sqlstate 'PLUE1' or sqlstate 'PLUE2' then
      v_code := sqlstate;
      -- La frase de la RPC (para la puerta): no lleva datos del titular.
      v_message := sqlerrm;
      v_outcome := case sqlstate
        when 'PLU02' then 'INVALID_TICKET'
        when 'PLU06' then 'ALREADY_CHECKED_IN'
        when 'PLU16' then 'WRONG_GATE'
        when 'PLUE1' then 'WRONG_EVENT'
        when 'PLUE2' then 'REVOKED'
        else 'NOT_ELIGIBLE'
      end;
      if v_code = 'PLUE1' then v_code := 'event_scope'; end if;
      if v_code = 'PLUE2' then v_code := 'credential_reissued'; end if;
  end;

  -- Las variables de PL/pgSQL no vuelven atrás con el subbloque: lo que se
  -- leyó antes de un rechazo no sale en la respuesta.
  if v_outcome <> 'ACCEPTED' then
    v_ticket := null;
    v_registration := null;
    v_check_in := null;
    v_result := null;
    -- Lectura sin bloqueo, sólo informativa: el id (si es de este evento) y el
    -- estado, para distinguir una anulación de un pago pendiente.
    if p_kind = 'ticket' then
      select jsonb_build_object('id', t.id), t.status into v_ticket, v_status
      from public.tickets t
      where t.qr_token = p_qr_token and t.event_id = p_event_id;
    else
      select jsonb_build_object('id', r.id), r.status into v_registration, v_status
      from public.event_registrations r
      where r.id = p_registration_id and r.event_id = p_event_id;
    end if;
    if v_code = 'PLU05' and v_status = 'cancelada' then v_outcome := 'CANCELLED'; end if;
  end if;

  v_response := jsonb_build_object(
    'message', v_message,
    'ticketId', v_ticket ->> 'id',
    'registrationId', v_registration ->> 'id',
    'checkIn', case when v_check_in is null then null else jsonb_build_object(
      'id', v_check_in ->> 'id',
      'scannedAt', v_check_in ->> 'scanned_at',
      'gate', v_check_in ->> 'gate',
      'accessWindowKey', v_check_in ->> 'access_window_key'
    ) end
  );

  update public.checkin_operations
  set status = 'completed',
      outcome = v_outcome,
      error_code = v_code,
      ticket_id = (v_ticket ->> 'id')::uuid,
      registration_id = (v_registration ->> 'id')::uuid,
      check_in_id = (v_check_in ->> 'id')::uuid,
      response = v_response,
      completed_at = clock_timestamp()
  where id = v_operation.id
  returning * into v_operation;

  return v_response || jsonb_build_object(
    'operationId', v_operation.id,
    'idempotencyKey', p_idempotency_key,
    'outcome', v_outcome,
    'errorCode', v_code,
    'replayed', false,
    'completedAt', v_operation.completed_at,
    -- El resultado completo de la RPC (con el titular) sólo viaja en la
    -- respuesta original; no se guarda.
    'result', case when v_outcome = 'ACCEPTED' then v_result end
  );
end;
$$;

revoke all on function public.staff_accredit(
  uuid, text, text, text, text, uuid, uuid, text, text, text, text, text, integer, jsonb
) from public, anon, authenticated;
grant execute on function public.staff_accredit(
  uuid, text, text, text, text, uuid, uuid, text, text, text, text, text, integer, jsonb
) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Resultado de una operación por su clave
-- ---------------------------------------------------------------------------
create or replace function public.staff_get_checkin_operation(
  p_event_id uuid,
  p_actor_id text,
  p_device_id text,
  p_idempotency_key text
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select o.response || jsonb_build_object(
    'operationId', o.id,
    'idempotencyKey', o.idempotency_key,
    'outcome', o.outcome,
    'errorCode', o.error_code,
    'replayed', true,
    'completedAt', o.completed_at
  )
  from public.checkin_operations o
  where o.event_id = p_event_id
    and o.actor_id = left(btrim(p_actor_id), 200)
    and o.device_id = left(coalesce(btrim(p_device_id), ''), 200)
    and o.idempotency_key = p_idempotency_key
    and o.status = 'completed';
$$;

revoke all on function public.staff_get_checkin_operation(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.staff_get_checkin_operation(uuid, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 4. Retención: una clave sólo sirve mientras un dispositivo pueda reintentar.
--    La cola offline más larga es la de la jornada (PLU17 rechaza otro día);
--    30 días deja margen para auditoría sin crecer sin límite.
-- ---------------------------------------------------------------------------
create or replace function public.staff_purge_checkin_operations(p_keep_days integer default 30)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
begin
  if p_keep_days is null or p_keep_days < 2 then
    raise exception 'La retención mínima es de 2 días.' using errcode = 'PLU01';
  end if;
  delete from public.checkin_operations
  where created_at < now() - make_interval(days => p_keep_days);
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.staff_purge_checkin_operations(integer)
  from public, anon, authenticated;
grant execute on function public.staff_purge_checkin_operations(integer) to service_role;

-- ---------------------------------------------------------------------------
-- 5. check_ins: sin escritura directa desde el servidor
-- ---------------------------------------------------------------------------
-- Ningún código del servidor inserta ni actualiza check_ins por la API REST:
-- todo pasa por funciones SECURITY DEFINER (dueño postgres). DELETE se
-- conserva (limpieza de tests y bajas que ya usan funciones propias).
revoke insert, update, truncate on table public.check_ins from service_role, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Verificación
-- ---------------------------------------------------------------------------
do $verification$
begin
  if has_table_privilege('service_role', 'public.check_ins', 'insert')
     or has_table_privilege('service_role', 'public.check_ins', 'update') then
    raise exception 'service_role no puede escribir check_ins directo.';
  end if;
  if has_table_privilege('service_role', 'public.checkin_operations', 'insert')
     or has_table_privilege('service_role', 'public.checkin_operations', 'update') then
    raise exception 'checkin_operations se escribe sólo por staff_accredit.';
  end if;
  if has_function_privilege('anon', 'public.staff_accredit(uuid, text, text, text, text, uuid, uuid, text, text, text, text, text, integer, jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.staff_accredit(uuid, text, text, text, text, uuid, uuid, text, text, text, text, text, integer, jsonb)', 'execute') then
    raise exception 'staff_accredit no puede quedar abierta al navegador.';
  end if;
  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public' and tablename = 'check_ins'
      and indexdef ilike '%unique%' and indexdef ilike '%access_window_key%'
  ) then
    raise exception 'Falta el índice único de uso por ventana en check_ins.';
  end if;
end
$verification$;
