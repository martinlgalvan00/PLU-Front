-- 12/12/2026, Pitbull: el usuario pidió que todo Seguridad pueda aprobar QRs,
-- tanto en la fila como al escanear. Vuelve admin.tickets.enable al
-- Administrador de Seguridad (lo había sacado 20280118120000): acredita,
-- rechaza, reabre o salda órdenes de entradas de su evento y ve el
-- comprobante, igual que el puesto (seguridad_plu_arg). Sigue sin Finanzas: ni Cobros, ni
-- afiliaciones, ni admin.payments.*. Idempotente: en la base real ya se
-- aplicó a mano el 12/12.
INSERT INTO "AccessRolePermission" ("roleId", "permissionKey")
SELECT r."id", 'admin.tickets.enable'
FROM "AccessRole" r
WHERE r."key" = 'coordinador_seguridad'
ON CONFLICT ("roleId", "permissionKey") DO NOTHING;
