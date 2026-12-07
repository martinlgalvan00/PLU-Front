-- El catálogo y las operaciones de puerta se validan en Express.
revoke all on function public.get_ticket_by_qr_token(uuid) from public, anon, authenticated;
revoke all on function plu_private.get_ticket_by_qr_token(uuid) from public, anon, authenticated;
grant execute on function public.get_ticket_by_qr_token(uuid) to service_role;
grant execute on function plu_private.get_ticket_by_qr_token(uuid) to service_role;

revoke all on function public.count_athlete_photos() from public, anon, authenticated;
revoke all on function public.is_athlete_portrait_public(text) from public, anon, authenticated;
revoke all on function public.broadcast_event_checkin_change() from public, anon, authenticated;

-- Otras políticas RLS referencian el evento para comprobar que está publicado.
revoke select on public.events from public, anon, authenticated;
grant select (id, organization_id, published) on public.events to anon, authenticated;
revoke select on public.public_events_view, public.event_sessions, public.event_combo_offers
  from public, anon, authenticated;
