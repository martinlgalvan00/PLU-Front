-- =============================================================================
-- Credenciales firmadas de entradas (QR "PT1", Ed25519) — fase 02.
--
-- Todo aditivo. Ninguna entrada existente cambia de QR ni deja de valer:
--   1. tickets.credential_generation: sube al reemitir la credencial firmada.
--      Una credencial firmada con una generación anterior se rechaza (online
--      por el servidor; offline por el manifiesto). Default 0 = nunca reemitida.
--   2. staff_reissue_ticket_credential: reemisión explícita por staff, con
--      auditoría. Opcionalmente rota también el qr_token viejo (para una
--      captura filtrada, hay que invalidar las dos representaciones).
--   3. staff_get_event_checkin_allowlist: re-emitida desde el cuerpo vigente
--      (20271207100000_door_privacy_hardening) agregando 'ticketId' y
--      'credentialGeneration' a cada entrada. El puesto offline necesita el
--      ticketId para cruzar un QR firmado (que no lleva el qr_token).
--
-- Las claves NO viven en la base: la base puede revocar (generación, estado
-- de la entrada) pero no puede autorizar una clave nueva. Ver
-- docs/TICKET_CREDENTIALS.md.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Generación de la credencial firmada
-- ---------------------------------------------------------------------------
alter table public.tickets
  add column if not exists credential_generation smallint not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'tickets_credential_generation_range'
  ) then
    alter table public.tickets
      add constraint tickets_credential_generation_range
      check (credential_generation between 0 and 255);
  end if;
end;
$$;

comment on column public.tickets.credential_generation is
  'Generación del QR firmado (PT1). Sube al reemitir; las anteriores quedan revocadas.';

-- ---------------------------------------------------------------------------
-- 2. Reemisión
-- ---------------------------------------------------------------------------
create or replace function public.staff_reissue_ticket_credential(
  p_ticket_id uuid,
  p_actor text default null,
  p_rotate_legacy boolean default true,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ticket public.tickets;
begin
  -- Mismo lock que el ingreso: una reemisión no se cruza con un check-in en curso.
  v_ticket := plu_private.lock_ticket_bundle(p_ticket_id);
  if v_ticket.id is null then raise exception 'Entrada no encontrada.' using errcode = 'PLU02'; end if;
  if v_ticket.status = 'cancelada' then
    raise exception 'La entrada está cancelada: no se reemite.' using errcode = 'PLU01';
  end if;
  if v_ticket.credential_generation >= 255 then
    raise exception 'La entrada llegó al máximo de reemisiones.' using errcode = 'PLU01';
  end if;

  update public.tickets
  set credential_generation = credential_generation + 1,
      qr_token = case when p_rotate_legacy then gen_random_uuid() else qr_token end,
      updated_at = now()
  where id = v_ticket.id
  returning * into v_ticket;

  -- Ni el token nuevo ni el viejo van a la auditoría: son credenciales.
  insert into public.domain_audit_logs(action, entity_type, entity_id, actor_type, actor_id, metadata)
  values ('ticket.credential_reissued', 'ticket', v_ticket.id::text, 'staff', left(coalesce(p_actor, ''), 200),
    jsonb_build_object('generation', v_ticket.credential_generation,
      'legacyRotated', coalesce(p_rotate_legacy, false),
      'reason', left(coalesce(p_reason, ''), 300)));

  return jsonb_build_object(
    'ticketId', v_ticket.id,
    'generation', v_ticket.credential_generation,
    'legacyRotated', coalesce(p_rotate_legacy, false)
  );
end;
$$;

revoke all on function public.staff_reissue_ticket_credential(uuid, text, boolean, text)
  from public, anon, authenticated;
grant execute on function public.staff_reissue_ticket_credential(uuid, text, boolean, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 3. Lista offline con ticketId y generación (cuerpo vigente de
--    20271207100000; sólo se suman las dos claves de la primera línea).
-- ---------------------------------------------------------------------------
create or replace function public.staff_get_event_checkin_allowlist(p_event_slug text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event public.events;
  v_tickets jsonb;
  v_registrations jsonb;
begin
  select * into v_event from public.events where slug = p_event_slug;
  if not found then raise exception 'Evento no encontrado.' using errcode = 'PLU02'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'ticketId', t.id, 'credentialGeneration', t.credential_generation,
    'qrToken', t.qr_token, 'ticketCode', t.ticket_code, 'gateCode', t.gate_code,
    'attendeeName', t.attendee_name, 'attendeeDni', t.attendee_dni,
    'ticketTypeId', t.ticket_type_id, 'ticketTypeName', tt.name,
    'ticketTypeDescription', tt.description,
    'validityMode', tt.qr_validity_mode,
    'credentialLabel', coalesce(t.credential_label, 'Entrada general'),
    'credentialScopes', coalesce(t.credential_scopes, array['gate_tickets']),
    'validFrom', w.valid_from, 'validUntil', w.valid_until,
    'validityStatus', w.validity_status, 'accessWindowKey', w.access_window_key,
    'status', t.status, 'checkedInAt', c.scanned_at
  )), '[]'::jsonb) into v_tickets
  from public.tickets t
  join public.ticket_types tt on tt.id = t.ticket_type_id
  cross join lateral plu_private.resolve_ticket_type_access_window(t.id, clock_timestamp()) w
  left join public.check_ins c on c.ticket_id = t.id and c.access_window_key = w.access_window_key
  where t.event_id = v_event.id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'credentialToken', a.credential_token,
    'qrToken', m.qr_token, 'memberCode', m.member_code,
    'registrationId', r.id, 'athleteName', a.full_name,
    'athleteDocument', a.document_id, 'division', r.division, 'category', r.category,
    'status', r.status, 'checkedInAt', c.scanned_at,
    'accessWindowKey', c.access_window_key
  )), '[]'::jsonb) into v_registrations
  from public.event_registrations r
  join public.athletes a on a.id = r.athlete_id
  left join lateral (
    select mm.qr_token, mm.member_code
    from public.memberships mm
    where mm.athlete_id = a.id
      and mm.status = 'activa'
      and coalesce(mm.start_date, plu_private.argentina_today()) <= plu_private.argentina_today()
      and coalesce(mm.expiration_date, plu_private.argentina_today() - 1) >= plu_private.argentina_today()
    order by mm.expiration_date desc nulls last
    limit 1
  ) m on true
  left join lateral (
    select c.scanned_at, c.access_window_key
    from public.check_ins c
    where c.registration_id = r.id
      and c.access_window_key = plu_private.competitor_access_window_key(clock_timestamp())
    order by c.scanned_at desc
    limit 1
  ) c on true
  where r.event_id = v_event.id
    and r.status = 'confirmada'
    and (not coalesce(v_event.requires_membership, true) or m.qr_token is not null);

  return jsonb_build_object('tickets', v_tickets, 'registrations', v_registrations);
end;
$$;

revoke all on function public.staff_get_event_checkin_allowlist(text)
  from public, anon, authenticated;
grant execute on function public.staff_get_event_checkin_allowlist(text)
  to service_role;
