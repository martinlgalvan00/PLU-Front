# Arquitectura — PLU ARG / Maximal

## Stack

- **Frontend:** Vite 8 + React 19 + CSS modular
- **API:** Express 5 en una única Vercel Function (`api/index.js`)
- **DB:** Supabase PostgreSQL: `plu_prisma` para identidad staff y `public` para dominios transaccionales
- **Pagos:** Mercado Pago Checkout Bricks (`Payment Brick` y `Card Payment Brick`) + Suscripciones
- **Emails:** Brevo API (adaptador en `src/services/emailService.js`)
- **Tests:** Vitest

## Capas

```
┌─────────────────────────────────────┐
│  pages/ + components/  (UI pura)    │
├─────────────────────────────────────┤
│  hooks/  (estado React)             │
├─────────────────────────────────────┤
│  services/  (negocio + adaptadores)│
├─────────────────────────────────────┤
│  lib/  (constantes, roles, utils)   │
└─────────────────────────────────────┘
         │                    │
         ▼                    ▼
   localStorage          server/ API
   (MVP demo)           + PostgreSQL
```

## Regla de oro

**La lógica de negocio vive en `services/`, no en componentes React.**

Los componentes solo renderizan y delegan eventos.

## MVP actual vs. target

| Capa         | MVP actual                                     | Target                                    |
| ------------ | ---------------------------------------------- | ----------------------------------------- |
| Persistencia | Supabase detrás de Express                     | Multi-organización completa               |
| Auth         | Cookie HTTP-only staff/atleta + Auth0 opcional | SSO institucional completo                |
| Pagos        | Bricks embebido + persistencia Supabase        | Validación sandbox y operación productiva |
| Emails       | Mock console                                   | Brevo templates                           |

## Infraestructura de datos v3

El modelo objetivo es multi-organización. `Organization` es la raíz operativa y
las entidades sensibles (`Event`, `Membership`, `TicketOrder`, `PaymentOrder`,
`AuditLog`, integraciones, etc.) llevan `organizationId` para consultas rápidas,
RLS y auditoría.

El navegador no escribe tablas ni RPC sensibles. Express valida la sesión y el
permiso, y usa `service_role` para ejecutar RPCs atómicas en Supabase. Prisma queda
acotado a usuarios, roles, permisos y sesiones del staff dentro del schema `plu_prisma`
de la misma base alojada. Las verificaciones QR públicas
exponen una proyección mínima sin DNI ni datos de pago.

## Autorización del staff

El RBAC jerárquico vive en Prisma. Conserva cuatro roles base oficiales:
`Super Admin`, `Administrador`, `PLU` y `Seguridad`, en ese orden, y admite
roles operativos personalizados sin crear nuevos niveles de autoridad.

- `AccessRole` define el rol visible, su plantilla base y si un Administrador
  puede asignarlo.
- `AccessPermission` contiene capacidades atómicas por módulo y acción.
- `AccessRolePermission` forma la matriz configurable.
- `User.accessRoleId` asigna la matriz al usuario; `User.role` queda como rol
  base compatible con integraciones existentes.

La sesión se rehidrata desde la base en cada request y expone `roleKey`,
`roleLabel` y `permissions`. Las rutas Express usan `requirePermission`; el
filtrado del menú y los controles deshabilitados en React son sólo una
representación de esa misma matriz, nunca la barrera de seguridad.

Los cambios de rol y permisos se ejecutan server-side, validan la jerarquía del
actor y generan auditoría. Super Admin y Administrador conservan matrices
protegidas con acceso total. Ambos pueden crear roles operativos y configurar
PLU, Seguridad y los roles personalizados; sólo Super Admin puede asignar
Administrador y nadie puede asignar Super Admin desde el panel. Los permisos de
gestión de usuarios y roles no se pueden delegar a niveles operativos.

La eliminación definitiva de staff queda fuera de la matriz delegable: exige el
rol base `admin_maximal`. Se ejecuta en una transacción Prisma; las relaciones
propias usan `ON DELETE CASCADE`, las referencias operativas e históricas usan
`ON DELETE SET NULL`, y el asiento `user.deleted` se confirma en la misma
transacción.

El portal `/evento/:slug/seguridad` exige `admin.checkin.execute`. Las cuentas
`seguridad_plu_arg` quedan limitadas al escáner en vivo de su
`User.eventId/eventSlug`. El escáner valida y registra con una sola solicitud
a `POST /api/tickets/checkin/station`. La respuesta trae el veredicto y, sólo si
la credencial es de ese evento, un bloque `person` acotado: nombre, credencial o
categoría, acceso de hoy a la entrada en calor y, ante un ingreso repetido, hora y
puerta del primero. Nunca lleva DNI, nacimiento, email ni el token del QR. La foto
del competidor va por `GET /api/tickets/checkin/station/portrait` con un enlace
firmado de dos minutos, atado a la cuenta y al evento del puesto. La pantalla
vuelve a "Listo" a los 8 segundos para no dejar los datos a la vista.
La API limita las listas, exportaciones y operaciones de back office al staff
autorizado. El servidor aplica el cierre a las 00:00 de Argentina posteriores
a la última jornada de `event_days`, con `ends_at` o `starts_at` como respaldo.
El barrido revoca los códigos y desactiva las cuentas temporales tras ese corte.

El token Supabase del staff sólo se emite cuando la matriz coincide exactamente
con una plantilla base conocida; las matrices modificadas y los roles
personalizados operan exclusivamente por la API Express. Los accesos
personales de puerta por evento también pasan por Express, que relee sus
sesiones para aplicar bajas y cambios de zona entre instancias.

## Runtime y entornos

Vite y Express se publican juntos. El frontend consume rutas relativas `/api`,
por lo que no necesita una URL de backend distinta ni CORS entre servicios.
Vercel concentra todo Express en una sola Function y conserva una URL estable
por rama:

- `main`: Production, dominio oficial y Supabase PROD.
- `dev`: Preview de rama, URL estable de aceptación y Supabase DEV.

El código es el mismo en ambos entornos; los datos y secretos no se comparten.
Las variables del sistema de Vercel resuelven automáticamente `APP_URL` y
`API_URL`. `SUPABASE_DATABASE_URL` se transforma en el datasource Prisma del
schema `plu_prisma` en runtime.

Las tareas que sólo modifican PostgreSQL (vencimiento de afiliaciones, reservas
y órdenes) corren con `pg_cron` dentro de Supabase. Las tareas que llaman
servicios externos se exponen como endpoints internos protegidos por
`CRON_SECRET`; no usan `setInterval` en la Function serverless.

## Sincronización en vivo

Vercel no sostiene conexiones largas, así que los avisos en vivo salen de
triggers de PostgreSQL con `realtime.send`. El mensaje nunca lleva datos de
una persona: trae sólo el slug del evento, que ya es público, o nada. El
navegador relee por la API con su sesión y sus permisos. Si Realtime falla, el
cambio se guarda igual y el sondeo lo cubre.

| Tópico | Evento | Lo emite | Quién relee |
|---|---|---|---|
| `public-catalog` | `catalog-changed` | `events`, interruptores de checkout | todo visitante: catálogo y disponibilidad |
| `event-capacity:<slug>` | `capacity-changed` | `event_registrations` | página del evento |
| `event-checkin:<slug>` | `checkin-changed`, `tickets-changed`, `registrations-changed` | ingresos, entradas, inscripciones, grilla, QR regenerado | puertas del evento: lista viva y offline |
| `ticket-orders` | `orders-changed` | `ticket_orders` | Cobros |
| `event-schedule:<slug>` | `schedule-changed` | tandas, días, tablados | grilla pública |
| `account-sync:<clave>` | `account-changed` | afiliación, inscripción, orden, cobro, observación, ingreso, tanda | la cuenta del atleta |

`<clave>` es `athletes.live_sync_key`, un UUID aleatorio que sólo recibe el
dueño en su snapshot. No es el id ni el token del QR. Los avisos son por
sentencia: cargar 200 filas emite uno por destinatario, no 200.

La cuenta del atleta relee el snapshot con `ETag`. La huella
(`get_athlete_snapshot_revision`) cubre todo lo que el snapshot muestra, ingreso
de hoy, evento y tanda incluidos, en una sola consulta. Con el aviso conectado,
el sondeo de respaldo baja de 60 s a 5 min, y lo mismo pasa con la grilla
pública. La puerta mantiene su sondeo de 30 s porque sus contadores también
cuentan los ingresos de las otras puertas.

## Integraciones

Todas las integraciones externas usan adaptadores inyectables. En producción, si faltan
credenciales la API falla de forma explícita; los mocks se reservan para tests y demo aislada.

## Flujo server-side de integraciones

Las integraciones no se procesan como llamadas sueltas desde la UI. El backend
las registra como eventos idempotentes y las conecta con entidades del dominio:

```
UI / proveedor externo
  -> API route
  -> workflow de aplicacion
  -> intento/evento idempotente persistido
  -> entidad de negocio
  -> adapter externo
```

Componentes actuales:

| Capa                      | Archivos                                                                                            |
| ------------------------- | --------------------------------------------------------------------------------------------------- |
| Store de eventos          | `payment_integration_events`, `embedded_payment_attempts` (Supabase)                                |
| Auditoría operativa       | `operational_event_logs`: identidad, Brick, ledger, webhooks y emails                               |
| Pagos                     | `server/modules/payments/paymentWorkflow.js`, `embeddedPaymentWorkflow.js`                          |
| Suscripciones             | `server/modules/subscriptions/subscriptionWorkflow.js`                                              |
| Combo afiliación + evento | `create_membership_registration_combo_order` (RPC Supabase)                                         |
| Campañas y códigos        | `promotion_campaigns`, `promotion_campaign_benefits`, `discount_codes`                              |
| Canje universal           | `athlete_redeem_promotion_code` (RPC Supabase) + `promotionCodeService.js`                          |
| Embudo promocional        | `promotion_campaign_events`, unlocks, redenciones y órdenes aprobadas                               |
| Credencial única          | `athletes.credential_token` + `get_membership_by_code_or_token` (RPC Supabase)                      |
| Recuperación              | `server/modules/payments/paymentRecoveryWorkflow.js`, `server/jobs/paymentRecoveryJob.js`           |
| Notificaciones            | `server/modules/notifications/notificationWorkflow.js`                                              |
| Controllers               | `server/routes/payments.js`, `server/routes/emails.js`                                              |
| Contrato de DB            | `prisma/schema.prisma` + migraciones versionadas en `supabase/migrations/` hasta `20260812160000_*` |

El checkout crea la orden primero. El navegador tokeniza el medio de pago con
MercadoPago.js, pero el backend vuelve a leer monto, moneda, concepto y referencia
desde la orden. El resultado inmediato se aplica de forma idempotente y el webhook
firmado actúa como confirmación canónica y mecanismo de recuperación.

El combo de afiliación e inscripción crea una sola orden y ambos derechos en
una RPC transaccional. La acreditación existente aplica `concept=combo` sobre
afiliación e inscripción juntas, de modo que no puede quedar confirmado un
derecho sin el otro por una escritura parcial.

La credencial QR del atleta identifica a la persona, no a una afiliación ni a
un torneo. Su payload contiene solamente `athletes.credential_token`, que no
cambia al acreditar el combo o renovar. Al escanear, Supabase proyecta la
afiliación y las inscripciones vigentes; el puesto de seguridad aporta el evento
que está acreditando. Las entradas generales conservan un token opaco separado,
con `tipo=ticket` y contexto de evento. La verificación pública de una entrada (`GET /api/tickets/verify/:qrToken`)
recorta el código de puerta y el juego de QRs; el preview de staff los conserva.
La proyección pública
(`public.get_membership_by_code_or_token`, `security definer`) sólo acepta el
token y recorta DNI, nacimiento, foto y puesto; la implementación en
`plu_private` es sólo `service_role` y la usa la puerta por
`staff_get_membership_by_code_or_token`
(`supabase/migrations/20271207100000_door_privacy_hardening.sql`). Los paths
con tokens al portador se enmascaran en los logs (`loggablePath`). La lectura compartida está en
`src/lib/athleteCredential.js`: la card y Mi QR usan `describeAthleteCredential` (si se abre desde un torneo, `focusEventSlug` elige esa inscripción),
la página pública del QR usa `describeDoorCredential`, y el escáner junto con
la lista de check-in usan `applyAthleteCheckinGate`. `parseCredentialScan` normaliza
lo que devolvió el lector antes de buscar, y la puerta usa el evento del puesto. Si falta la afiliación que
el meet pide, el escaneo queda en `not_ready` y la fila en `needs_membership`.
El ingreso de un competidor es uno por día calendario de
`America/Argentina/Buenos_Aires`
(`supabase/migrations/20271116120000_competitor_daily_access.sql`).

El alcance temporal de cada QR de entrada también se persiste como snapshot
inmutable (`tickets.valid_from` / `tickets.valid_until`) al emitirlo, derivado de
las jornadas asignadas al tipo. La RPC autoritativa de check-in valida esa
ventana con fin exclusivo y la allowlist offline transporta los mismos límites;
editar el catálogo después de una venta no amplía ni reduce un acceso ya emitido.

Para cobros únicos se usa `Payment Brick`. Para planes mensuales o anuales
recurrentes se usa `Card Payment Brick`, que entrega el token efímero requerido
para autorizar una suscripción. PLU no almacena números de tarjeta ni tokens.

## Recuperación y operación de pagos

El webhook se guarda primero como inbox durable y después se reclama con lock.
Si Mercado Pago, Supabase o la API fallan, el evento pasa a `failed` con backoff
exponencial. `paymentRecoveryJob` recupera eventos vencidos y reconcilia contra
el recurso canónico de Mercado Pago. `FOR UPDATE SKIP LOCKED` permite ejecutar
varias instancias sin procesar dos veces el mismo trabajo.

Los intentos del Brick distinguen pagos de suscripciones. Sólo los pagos se
reconcilian con `/v1/payments/{id}`; las suscripciones se recuperan mediante sus
eventos `subscription_preapproval` y `subscription_authorized_payment`.

Los errores de inicialización/render del Brick se reportan con una capacidad de
orden válida y sin datos de tarjeta. El ledger canónico emite eventos append-only
para todos sus estados, incluidos rechazo, cancelación y reembolso. Altas y
sesiones se registran en la misma vista de auditoría bajo la fuente `identity`.

El panel Finanzas consume endpoints protegidos por rol para mostrar fallas,
reintentos, conciliaciones pendientes y suscripciones en mora. Un operador
autorizado puede ejecutar una recuperación general o reintentar un evento
puntual sin modificar directamente estados de negocio.

El estado de una orden se deriva del ledger completo de intentos y no del orden
de llegada de los webhooks. Las RPC de aplicación bloquean la orden, validan
monto, moneda y referencia, rechazan la reutilización cross-order del payment ID
y aplican en la misma transacción el pago y el derecho asociado.

La identidad externa de un pago se registra además en
`payment_provider_registry`, única para ambos ledgers (`athlete_payments` y
`ticket_payments`). Las suscripciones guardan un snapshot económico inmutable
del plan y se preparan con una RPC atómica que bloquea orden, plan, afiliación y
suscripción. El primer cobro recurrente consume la orden y el ciclo reservados;
los siguientes crean una orden por ciclo, sin duplicar vigencia.
