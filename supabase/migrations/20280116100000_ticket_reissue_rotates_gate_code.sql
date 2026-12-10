-- La reemisión con rotación también cambia el código dictado de la entrada.
--
-- `staff_reissue_ticket_credential` existe para una captura filtrada: rota el
-- QR, pero dejaba igual el `gate_code` (XXX-XXX), que viaja impreso al lado
-- del QR en el PDF y en la billetera. El código es un alias del QR vigente
-- (`findQrTokenByGateCode`), así que quien tenía la captura seguía entrando
-- con sólo dictarlo, y el titular con el QR nuevo recibía "ya usada".
-- El atleta ya rota su código junto con el QR (20280112100000); la entrada no.
--
-- Auditoría independiente de la puerta, 09/12/2026 (hallazgo A-01).
-- Sólo se reemplaza la función: no toca datos ni cambia su firma o permisos.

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
      -- El código dictado es un alias del QR: se revoca con él.
      gate_code = case when p_rotate_legacy then plu_private.new_unique_gate_code() else gate_code end,
      updated_at = now()
  where id = v_ticket.id
  returning * into v_ticket;

  -- Ni el token ni el código (nuevos o viejos) van a la auditoría: son credenciales.
  insert into public.domain_audit_logs(action, entity_type, entity_id, actor_type, actor_id, metadata)
  values ('ticket.credential_reissued', 'ticket', v_ticket.id::text, 'staff', left(coalesce(p_actor, ''), 200),
    jsonb_build_object('generation', v_ticket.credential_generation,
      'legacyRotated', coalesce(p_rotate_legacy, false),
      'gateCodeRotated', coalesce(p_rotate_legacy, false),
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
