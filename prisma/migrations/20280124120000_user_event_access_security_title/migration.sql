-- Función de cada responsable dentro de Seguridad de un evento (decisión del
-- usuario, 11/12/2026): «Staff técnico», «Jefe de puerta»… Es por evento y
-- por persona: vive en la asignación (UserEventAccess), no en el rol, porque
-- una cuenta tiene un solo rol y la misma persona puede tener funciones
-- distintas en cada torneo. Nula = sin función cargada (se muestra el rol).
-- Aditiva e idempotente: el código anterior no la lee.
ALTER TABLE "UserEventAccess" ADD COLUMN IF NOT EXISTS "securityTitle" TEXT;

ALTER TABLE "UserEventAccess" DROP CONSTRAINT IF EXISTS "UserEventAccess_securityTitle_length";
ALTER TABLE "UserEventAccess" ADD CONSTRAINT "UserEventAccess_securityTitle_length"
  CHECK ("securityTitle" IS NULL OR char_length("securityTitle") BETWEEN 2 AND 40);
