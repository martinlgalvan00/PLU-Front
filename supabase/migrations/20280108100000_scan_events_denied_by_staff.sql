-- "No pasa" del puesto de Seguridad en la auditoría (07/12/2026).
--
-- Desde que Seguridad confirma cada ingreso, el puesto identifica primero
-- (preview) y la persona entra solo si alguien toca "Confirmar ingreso". Si
-- toca "No pasa" no se registra el ingreso, y hasta ahora tampoco quedaba
-- rastro. Ese rechazo es una decisión del operador: se guarda en
-- checkin_scan_events con outcome `denied_by_staff` y evidence `operator`.
--
-- Solo amplía el check de outcomes. Re-ejecutable.

alter table public.checkin_scan_events
  drop constraint if exists checkin_scan_events_outcome_check;

alter table public.checkin_scan_events
  add constraint checkin_scan_events_outcome_check check (outcome in (
    'checked_in', 'ready', 'already_used', 'not_ready', 'not_found',
    'invalid', 'wrong_zone', 'not_yet_valid', 'expired', 'no_registration',
    'denied_by_staff'
  ));
