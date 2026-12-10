-- El Administrador de Seguridad no toca plata (decisión del usuario, 10/12/2026):
-- ni comprobantes ni aprobar, rechazar, reabrir o saldar órdenes de entradas.
-- Eso queda en Finanzas (admin.payments.approve). Conserva el seguimiento de
-- escaneos (admin.checkin.audit, 20271204110000), el equipo y el escaneo.
-- Idempotente: en la base real ya se aplicó a mano el 10/12.
DELETE FROM "AccessRolePermission"
WHERE "permissionKey" = 'admin.tickets.enable'
  AND "roleId" IN (SELECT "id" FROM "AccessRole" WHERE "key" = 'coordinador_seguridad');
