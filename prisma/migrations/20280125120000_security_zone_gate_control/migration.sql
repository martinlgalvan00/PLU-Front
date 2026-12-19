-- Control de ingreso (decisión del usuario, 12/12/2026, Pitbull): una segunda
-- puerta después de la principal. Quien ya entró hoy por otra puerta pasa en
-- verde sin escribir nada; quien no, entra como en la principal. Lo decide el
-- servidor (shared/securityZoneScope.js); las RPC de check-in reciben
-- gate_tickets y no conocen este valor.
-- Aditiva e idempotente: el código anterior no la crea ni la lee.
ALTER TYPE "EventSecurityZoneScope" ADD VALUE IF NOT EXISTS 'gate_control';
