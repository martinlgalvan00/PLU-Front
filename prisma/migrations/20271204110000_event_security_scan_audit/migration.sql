INSERT INTO "AccessPermission" ("key", "module", "action", "label", "description", "sortOrder")
VALUES (
  'admin.checkin.audit',
  'checkin',
  'audit',
  'Consultar escaneos',
  'Ver el seguimiento de escaneos en los eventos autorizados.',
  103
)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "AccessRolePermission" ("roleId", "permissionKey")
SELECT "id", 'admin.checkin.audit'
FROM "AccessRole"
WHERE "key" IN ('admin_maximal', 'admin_plu_arg', 'coordinador_seguridad')
ON CONFLICT ("roleId", "permissionKey") DO NOTHING;

UPDATE "AccessRole"
SET "name" = 'Administrador de Seguridad',
    "description" = 'Administra el equipo, los puestos y el seguimiento de escaneos de sus eventos.',
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'coordinador_seguridad';

UPDATE "EventSecurityZone" AS old
SET "name" = 'Entrada en calor', "updatedAt" = CURRENT_TIMESTAMP
WHERE old."name" = 'Calentamiento'
  AND old."scope" = 'athletes_coaches'
  AND NOT EXISTS (
    SELECT 1
    FROM "EventSecurityZone" AS configured
    WHERE configured."eventId" = old."eventId"
      AND lower(configured."name") = 'entrada en calor'
  );
