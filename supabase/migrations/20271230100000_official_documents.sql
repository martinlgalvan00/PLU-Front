-- Documentos oficiales verificables: certificados de inscripción, de
-- acreditación y de participación, constancia de afiliación y listados de
-- contingencia para la puerta. Re-ejecutable.
--
-- Cada fila es un documento emitido una vez: lo que dice (`snapshot`, datos
-- mínimos), quién lo firmó (`key_id` + `signed_token`, Ed25519 desde Express)
-- y si se revocó. La verificación pública entra por `verification_code`
-- (80 bits al azar, Crockford base32), nunca por el id ni por datos de la
-- persona, así que no se puede recorrer el padrón probando códigos.
--
-- Append-only: no se borra ni se reescribe. Lo único que cambia después de
-- emitir es la revocación (una sola vez) y el puntero al reemplazo. Las FK a
-- evento/inscripción/atleta quedan en null si esas filas se borran: el
-- documento sigue verificando con su snapshot y la verificación avisa que el
-- origen ya no existe.
--
-- La escribe y la lee solo el servidor (service_role). Sin grants para anon
-- ni authenticated.

create table if not exists public.official_documents (
  id uuid primary key,
  serial bigint generated always as identity,
  verification_code text not null unique
    check (verification_code ~ '^[0-9A-HJKMNP-TV-Z]{16}$'),
  kind text not null check (kind in (
    'registration_certificate',
    'accreditation_certificate',
    'participation_certificate',
    'membership_certificate',
    'contingency_list'
  )),
  -- Qué cosa certifica, para no emitir dos documentos vivos de lo mismo:
  -- `registration:<id>`, `membership:<id>`, `list:<evento>:<partición>`.
  subject_key text not null check (char_length(subject_key) between 1 and 200),
  version integer not null default 1 check (version between 1 and 10000),
  event_id uuid references public.events (id) on delete set null,
  registration_id uuid references public.event_registrations (id) on delete set null,
  athlete_id uuid references public.athletes (id) on delete set null,
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object' and pg_column_size(snapshot) < 16384),
  key_id text not null check (key_id ~ '^[A-Za-z0-9_-]{1,40}$'),
  signed_token text not null check (char_length(signed_token) <= 4096),
  issued_at timestamptz not null default now(),
  issued_by text not null check (char_length(issued_by) between 1 and 200),
  revoked_at timestamptz,
  revoked_reason text check (revoked_reason is null or char_length(revoked_reason) between 3 and 500),
  revoked_by text check (revoked_by is null or char_length(revoked_by) between 1 and 200),
  superseded_by uuid references public.official_documents (id) on delete restrict,
  check ((revoked_at is null) = (revoked_reason is null) and (revoked_at is null) = (revoked_by is null))
);

-- Uno vivo por sujeto: la emisión repetida devuelve el mismo documento y un
-- listado nuevo de la misma partición tiene que reemplazar al anterior.
create unique index if not exists official_documents_one_active_per_subject
  on public.official_documents (kind, subject_key)
  where revoked_at is null;

create index if not exists official_documents_event_idx
  on public.official_documents (event_id, kind, issued_at desc);

create index if not exists official_documents_athlete_idx
  on public.official_documents (athlete_id, issued_at desc)
  where athlete_id is not null;

alter table public.official_documents enable row level security;
revoke all on public.official_documents from anon, authenticated;
grant select, insert, update on public.official_documents to service_role;

-- ---------------------------------------------------------------------
-- Append-only
-- ---------------------------------------------------------------------
create or replace function plu_private.official_documents_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Los documentos oficiales no se borran: se revocan.'
      using errcode = 'PLU01';
  end if;

  if new.id is distinct from old.id
    or new.serial is distinct from old.serial
    or new.verification_code is distinct from old.verification_code
    or new.kind is distinct from old.kind
    or new.subject_key is distinct from old.subject_key
    or new.version is distinct from old.version
    or new.snapshot is distinct from old.snapshot
    or new.key_id is distinct from old.key_id
    or new.signed_token is distinct from old.signed_token
    or new.issued_at is distinct from old.issued_at
    or new.issued_by is distinct from old.issued_by
    -- Las FK solo pueden pasar a null (borrado del origen), nunca cambiar.
    or (new.event_id is not null and new.event_id is distinct from old.event_id)
    or (new.registration_id is not null and new.registration_id is distinct from old.registration_id)
    or (new.athlete_id is not null and new.athlete_id is distinct from old.athlete_id)
  then
    raise exception 'Un documento oficial emitido no se modifica.' using errcode = 'PLU01';
  end if;

  if old.revoked_at is not null and (
    new.revoked_at is distinct from old.revoked_at
    or new.revoked_reason is distinct from old.revoked_reason
    or new.revoked_by is distinct from old.revoked_by
  ) then
    raise exception 'La revocación de un documento no se reescribe.' using errcode = 'PLU01';
  end if;

  if old.superseded_by is not null and new.superseded_by is distinct from old.superseded_by then
    raise exception 'El reemplazo de un documento no se reescribe.' using errcode = 'PLU01';
  end if;

  return new;
end;
$$;

revoke all on function plu_private.official_documents_append_only() from public, anon, authenticated;

drop trigger if exists official_documents_append_only on public.official_documents;
create trigger official_documents_append_only
  before update or delete on public.official_documents
  for each row execute function plu_private.official_documents_append_only();

-- ---------------------------------------------------------------------
-- Emisión atómica
-- ---------------------------------------------------------------------
-- p_mode = 'reuse': si ya hay uno vivo del mismo sujeto, lo devuelve sin
--   emitir otro (los certificados: pedirlo dos veces da el mismo).
-- p_mode = 'supersede': revoca el vivo como reemplazado y emite el nuevo
--   (los listados: una sola copia operativa por partición). Exige que
--   `version` sea la siguiente a la viva, así dos emisiones simultáneas no
--   terminan las dos "activas": la segunda choca con PLU_DOC_CONFLICT.
create or replace function public.staff_issue_official_document(p_doc jsonb, p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text := p_doc ->> 'kind';
  v_subject text := p_doc ->> 'subject_key';
  v_version integer := coalesce((p_doc ->> 'version')::integer, 1);
  v_active public.official_documents;
  v_row public.official_documents;
begin
  if p_mode not in ('reuse', 'supersede') then
    raise exception 'Modo de emisión inválido.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('official_document:' || v_kind || ':' || v_subject, 0));

  select * into v_active
  from public.official_documents
  where kind = v_kind and subject_key = v_subject and revoked_at is null;

  if found and p_mode = 'reuse' then
    return jsonb_build_object('reused', true, 'document', to_jsonb(v_active));
  end if;

  if v_version <> coalesce(v_active.version, 0) + 1 then
    raise exception 'Otro documento de este sujeto se emitió recién. Volvé a intentar.'
      using errcode = 'P0001', hint = 'PLU_DOC_CONFLICT';
  end if;

  if v_active.id is not null then
    update public.official_documents
    set revoked_at = now(),
        revoked_reason = 'Reemplazado por la versión ' || v_version,
        revoked_by = p_doc ->> 'issued_by'
    where id = v_active.id;
  end if;

  insert into public.official_documents (
    id, verification_code, kind, subject_key, version, event_id, registration_id,
    athlete_id, snapshot, key_id, signed_token, issued_at, issued_by
  ) values (
    (p_doc ->> 'id')::uuid,
    p_doc ->> 'verification_code',
    v_kind,
    v_subject,
    v_version,
    nullif(p_doc ->> 'event_id', '')::uuid,
    nullif(p_doc ->> 'registration_id', '')::uuid,
    nullif(p_doc ->> 'athlete_id', '')::uuid,
    p_doc -> 'snapshot',
    p_doc ->> 'key_id',
    p_doc ->> 'signed_token',
    (p_doc ->> 'issued_at')::timestamptz,
    p_doc ->> 'issued_by'
  )
  returning * into v_row;

  if v_active.id is not null then
    update public.official_documents set superseded_by = v_row.id where id = v_active.id;
  end if;

  return jsonb_build_object('reused', false, 'document', to_jsonb(v_row));
end;
$$;

revoke all on function public.staff_issue_official_document(jsonb, text) from public, anon, authenticated;
grant execute on function public.staff_issue_official_document(jsonb, text) to service_role;
