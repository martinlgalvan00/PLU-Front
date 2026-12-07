# Preparación para producción — PLU ARG / Maximal

Auditoría del 05/12/2026 sobre la rama `feat/seguridad-eventos`. Cubre la
venta de entradas, la inscripción, los cobros con Mercado Pago, el ingreso
en la puerta, la resiliencia y la operación del día del torneo.

**Qué incluye este documento.** Junta en un solo lugar varios entregables:

| Entregable | Dónde está |
|---|---|
| Resiliencia, rendimiento y testing | este documento |
| Amenazas y hallazgos de seguridad | [`SECURITY.md`](./SECURITY.md) §1c |
| Operación del día del torneo y recuperación ante desastres | [`EVENT_DAY_RUNBOOK.md`](./EVENT_DAY_RUNBOOK.md) |
| Checklist de salida a producción | [`GO_LIVE_CHECKLIST.md`](./GO_LIVE_CHECKLIST.md) |

**Qué se revisó.** El código del repositorio y una base Supabase local
levantada con todas las migraciones del repo. No se tocó la base hosteada ni
Vercel, y no se hizo ningún despliegue. Lo que solo se puede comprobar en
producción está en el checklist, como verificación pendiente, y no figura acá
como hecho.

---

## 1. Veredicto

**GO CONDICIONAL.**

Cuando el sistema tiene conexión, el núcleo transaccional aguanta la
concurrencia. Lo prueban carreras reales contra Postgres (§4):

- una entrada no entra dos veces;
- la última entrada no se vende dos veces;
- un reintento no duplica la orden.

La auditoría no encontró ningún P0.

**Resuelto después de la primera versión de este documento (05/12):**

- **A-P1-2.** Un pago aprobado tarde sobre una reserva vencida se honra si
  todavía queda cupo. Si no queda, la orden queda cerrada y marcada para
  devolver: no se manda la confirmación y el panel muestra la marca.
- **A-P2-2.** El reintento de una inscripción ya creada devuelve la misma
  orden aunque entre medio se haya agotado el evento o cerrado la ventana.
- **D-P1-3.** En producción, `/api/ready` responde 503 si falta una variable
  crítica.
- **D-P1-4.** Hay un monitor programado en GitHub Actions
  (`.github/workflows/uptime.yml`).
- **Migraciones aplicadas en la hosteada**, con OK del usuario:
  - `20271209100000`: credenciales en vivo;
  - `20271210100000`: el vencimiento de las órdenes financiadas vuelve al
    barrido.

  Quedaron verificadas contra la base después de aplicarlas.

Para pasar a **GO** faltan cuatro condiciones:

1. **Aplicar el sello nuevo de la lista de puerta** (B-P2-5,
   `20271213100000`). Sin él, un puesto podía recibir "sin cambios" (304) y
   quedarse con una lista vieja, con entradas canceladas todavía admisibles
   offline. Es compatible con el código desplegado y se puede aplicar sola.
2. **Desplegar el código de esta rama junto con dos migraciones**, que viajan
   con él:
   - `20271211100000` (pago tardío): aplicarla sin el código haría que se
     frenen las entradas pero salga igual el mail de confirmación;
   - `20271211120000` (reintento de inscripción): es compatible con el
     código desplegado.

   Las tres migraciones están validadas en local y **sin aplicar**. Cada una
   necesita un OK aparte.
3. **Verificar en producción lo que el repo no puede probar:**
   - `/api/ready` en 200 después del deploy: ahora incluye la configuración;
   - los crons respondiendo;
   - la URL de notificación de MP;
   - backups y PITR en Supabase;
   - cupo de Brevo.

   El detalle está en el checklist.
4. **Que el monitor avise a alguien.** El workflow corre recién cuando esté
   en la rama por defecto de GitHub. Para el día del torneo conviene sumar
   un monitor externo, porque GitHub puede demorar los schedules.

Sin los puntos 1 y 2, el veredicto para un torneo con venta en puerta y
señal inestable es **NO-GO**.

---

## 2. Hallazgos

Prioridades:

- **P0**: rompe la integridad o la seguridad hoy.
- **P1**: puede pasar el día del torneo con impacto real.
- **P2**: ocurre en condiciones específicas.
- **P3**: endurecimiento.

Estados:

- **Corregido**: hay código y test.
- **Abierto**: no se tocó.
- **Decisión**: necesita una definición de negocio.

### A. Cobros

| ID | P | Hallazgo | Estado |
|---|---|---|---|
| A-P1-1 | P1 | La revalidación y la recuperación consultaban a MP siempre con la cuenta global. Un pago cobrado por una cuenta vinculada por OAuth nunca se reconciliaba. | **Corregido**. `createMercadoPagoResolverForOrders` elige la cuenta de cada orden. |
| A-P1-2 | P1 | Un pago aprobado después del vencimiento de la orden reactivaba las entradas sin volver a mirar el cupo. | **Corregido** en la migración `20271211100000` (sin aplicar). Si queda cupo, se honra; si no, `needs_refund`: sin confirmación y con marca en el panel. El webhook de reembolso limpia la marca. Test: `ticketLateApprovalCapacity.integration`. |
| A-P1-3 | P1 | Una IPN de un pago ya procesado se descartaba como duplicada, aunque MP la reenvía justamente cuando cambió el estado (reembolso, contracargo). | **Corregido**. La IPN sobre un evento procesado se reprocesa; el webhook firmado sigue sin volver a consultar. |
| A-P1-4 | P1 | Ventanas cortas: la revalidación tomaba 25 órdenes por corrida y la búsqueda de órdenes sin pago local miraba 6 h. Un corte de MP de una tarde dejaba órdenes afuera para siempre. | **Corregido**: 100 órdenes y 26 h. |
| A-P2-1 | P2 | El vencimiento de las órdenes financiadas había quedado fuera del barrido `expire-domain-orders-sweep`. | **Corregido** en la migración `20271210100000`, **aplicada** en la hosteada el 05/12. |
| A-P2-2 | P2 | El reintento de una inscripción ya creada devolvía PLU04/PLU03 si entre medio el staff marcó el evento como `agotado` o se cerró la ventana: el lookup de idempotencia corría después de los chequeos de estado. (Ningún trigger pone `agotado` solo; lo marca el staff.) | **Corregido** en la migración `20271211120000` (sin aplicar), para inscripción simple y combo. Test: `registrationRetryAfterLastSlot.integration`. |
| A-P2-3 | P2 | No hay detección de doble cobro: dos pagos aprobados para la misma orden. | **Abierto**. |
| A-P3-x | P3 | Los catch de lectura de perfiles de cobro eran silenciosos. Una clave de cifrado rotada apagaba sin rastro todas las cuentas vinculadas. | **Corregido**: `payment.profile_secrets_unreadable` y `payment.profile_list_failed` quedan en el log. |

### B. Puerta e ingreso

| ID | P | Hallazgo | Estado |
|---|---|---|---|
| B-P1-1 | P1 | **Respuesta perdida.** El servidor registraba el ingreso pero el teléfono no recibía la respuesta. Al reintentar, el puesto mostraba "ya usada" en rojo y el operador rechazaba a alguien que ya había entrado legítimamente. | **Corregido**. El servidor devuelve `previous.byCurrentAccount`. `resolveStationReplay` convierte ese "ya usada" en "ingresó" solo si se cumplen cuatro condiciones (ver nota). |
| B-P2-1 | P2 | Un override puede convertir un pase por día en uso único total. | **Decisión**: confirmar la semántica esperada. |
| B-P2-2 | P2 | Sin precheck de vigencia en Node: la validez se resuelve recién en la RPC. Es correcto, pero cuesta un viaje más. | **Abierto** (rendimiento, no integridad). |
| B-P2-3 | P2 | Una credencial de atleta rotada no se propaga al puesto offline hasta la próxima sincronización. | **Abierto**. Se cubre en parte con B-P2-5. |
| B-P2-4 | P2 | El "esto lo entré yo" se mide por cuenta, no por dispositivo. Dos teléfonos con la misma cuenta de puerta se ven como uno solo. | **Abierto** y aceptado: una cuenta por puesto es la operación recomendada. |
| B-P2-5 | P2 | Entradas o inscripciones canceladas siguen admitiéndose **offline** en un puesto que sincronizó antes de la cancelación. Con conexión se rechazan bien. | **Mitigado** en `20271213100000` (sin aplicar). El sello de la lista (ETag) miraba `max(updated_at)` y conteos: varias escrituras no tocan `updated_at`, y no miraba fechas del evento, jornadas, tandas ni jornadas por tipo de entrada. El puesto recibía 304 y se quedaba con la lista vieja. Ahora es una huella de lo que la lista devuelve (unos 23 ms con 3000 filas). Test: `checkinAllowlistRevision.integration` (falla con el sello viejo). Queda el hueco físico: un puesto que ya estaba sin conexión cuando se canceló. Ese ingreso se rechaza al sincronizar y aparece como conflicto. |
| B-P2-6 | P2 | "Mis tickets" leía las órdenes cerradas (vencidas, canceladas, reembolsadas, rechazadas) dentro del mismo tope de 50 que las vigentes: quien reintentó el checkout varias veces podía dejar de ver una compra buena. Además, una entrada `cancelada` dentro de una orden acreditada se llevaba su QR y su código. | **Corregido** (código, sin migración). Las cerradas viajan aparte en `closedOrders` (`{ reference, status, eventTitle, eventSlug, eventStartsAt, closedAt }`, tope 20, sin entradas ni QR), y el QR y el código viajan solo con la entrada `pagada`. El cliente que las oculta y avisa solo las de eventos que todavía no pasaron está **cerrado** en `feat/compras-canceladas-ocultas` (2fc43e3a, sobre dev). Al mergear, el único archivo en común es `src/services/ticketApi.js`, en funciones distintas. Test: `accountTicketRepository`. |
| B-P3-1 | P3 | El freno PLU17 (pase de otro evento en el puesto) no corría con la lectura de producción, porque `locateTicketForCheckIn` no traía el slug. | **Corregido** (join `events(slug)`, con test). |
| B-P3-2 | P3 | El código manual del puesto no pasaba por el limitador de códigos de puerta. | **Corregido**: `stationDoorCodeLimiter`, 90 códigos/min. |
| B-P3-3 | P3 | Si la zona no está configurada, el chequeo de zona deja pasar (fail-open). | **Abierto**. Es el comportamiento heredado y cambiarlo exige configurar todas las zonas. |
| B-P3-4 | P3 | `access_usage_mode` no llegaba al chequeo de ventana. | **Corregido** (join `ticket_types`). |
| B-P3-5 | P3 | Rotar el QR después de un reenvío no invalida capturas viejas mientras el puesto está offline. | **Abierto**. |

> **Nota sobre B-P1-1.** `resolveStationReplay` convierte el "ya usada" en
> "ingresó" solo si se cumplen las cuatro condiciones:
>
> - el mismo puesto lo registró;
> - es el mismo código que quedó pendiente;
> - el reintento llega dentro de 2 minutos;
> - el registro tiene menos de 2 minutos según el reloj del servidor.
>
> En cualquier otro caso sigue en rojo.

### C. Seguridad

Ver [`SECURITY.md`](./SECURITY.md) §1c. Resumen:

- No hay P0 ni P1.
- **C-P2, IDOR por grants viejos:** borrar un evento dejaba vivos los permisos
  de organizador sobre él. **Corregido**: se borran junto con el evento, y el
  job diario purga los huérfanos.
- **P3 corregidos:**
  - inyección de filtros en las búsquedas de PostgREST;
  - `/ready` abría dos consultas por pedido;
  - un email quedaba en un log;
  - el DNI y el apto médico quedaban un día en la caché del navegador.
- `npm audit`: 0 vulnerabilidades.

### D. Infraestructura

| ID | P | Hallazgo | Estado |
|---|---|---|---|
| D-P1-1 | P1 | El cliente de Supabase no tenía timeout. Una consulta colgada consumía los 60 s de la función y retenía el slot del pooler. | **Corregido**: 20 s por pedido (`fetchWithTimeout`), combinable con el `signal` del llamador. |
| D-P1-2 | P1 | El mail de Brevo corría dentro del request del webhook, con reintentos largos. | **Corregido**: dentro del request, 6 s y un intento. Los reintentos quedan para los jobs. |
| D-P1-3 | P1 | No había validación de variables de entorno, y `/ready` no informaba configuración faltante. | **Corregido**. En producción, `/api/ready` da 503 con `failing: ["config"]` si falta una variable crítica; los nombres van solo al log. Test: `healthReadyConfig`. |
| D-P1-4 | P1 | Ninguna alerta avisaba si la API se caía. | **Mitigado**. `.github/workflows/uptime.yml` revisa `/api/ready` cada 10 minutos y GitHub avisa por mail si falla. Corre recién cuando esté en la rama por defecto. Sentry queda como decisión, porque suma una dependencia. |
| D-P2-2/3 | P2 | No hay presupuesto de tiempo por etapa dentro de los jobs largos. | **Abierto**. |
| D-P2-4 | P2 | `/ready` sin caché: una ráfaga ocupaba los 15 slots del pooler. | **Corregido**: el resultado se reusa 10 s. |
| D-P2-5 | P2 | No había procedimiento documentado de backup ni de restauración. | **Documentado** en el runbook; la verificación sigue pendiente en el checklist. |

### Bug encontrado por las pruebas nuevas

Dos compras simultáneas con la misma clave de idempotencia (doble toque, o un
reintento del navegador antes de la primera respuesta) devolvían **409
`23505`** en vez de la orden. Las dos transacciones pasan el lookup antes de
que alguna inserte, y el índice único frena a la segunda.

**Corregido** en `supabaseTicketRepository.createOrder`: ante esa colisión
puntual se reintenta una vez, y el reintento encuentra la orden de la
primera. Lo cubren `tests/ticketOrderIdempotencyRace.test.js` y la prueba de
concurrencia real.

---

## 3. Escenarios de falla

Leyenda:

- ✅: verificado con test.
- 🟡: verificado leyendo el código, sin test específico, o cubierto en parte.
- ⚠️: limitación conocida.
- ❌: no verificado.

| # | Escenario | Resultado | Evidencia |
|---|---|---|---|
| 1 | Dos dispositivos escanean a la vez la misma entrada de uso único | ✅ Entra uno; los demás reciben PLU06 | `concurrencyGuards`: 8 escaneos simultáneos → 1×200, 7×409 y 1 fila en `check_ins` |
| 2 | QR en un puesto y código manual en otro | ✅ Entra uno; los otros ven "ya usada" | `concurrencyGuards`: QR + `gate_code` + QR en tres cuentas de puerta |
| 3 | Escaneo repetido | ✅ "Ya usada", con hora y puerta del ingreso anterior | `concurrencyGuards`, `ticketCheckinDuplicate` |
| 4 | Entrada de otro evento | ✅ No ingresa | `securityEventScope`: QR ajeno en el puesto propio → 200 sin `checked_in`; slug ajeno → 403 |
| 5 | Entrada cancelada o revocada | 🟡 Con conexión se rechaza (`staff_check_in_ticket` exige `pagada`). El broadcast refresca la lista offline de los puestos conectados. La cuenta y el link de compra no muestran QR ni código si la entrada no está `pagada`. ⚠️ Un puesto que ya estaba sin conexión la deja pasar, y queda como conflicto al sincronizar | B-P2-5 |
| 6 | Entrada sin pago autorizado | 🟡 Igual que el 5: con conexión se rechaza por estado | Función SQL |
| 7 | La cámara deja de funcionar | 🟡 El puesto acepta el código manual de 6 caracteres | `stationScanSchema` |
| 8 | QR dañado o ilegible | 🟡 Mismo recurso: código manual o búsqueda por DNI/número | Ídem |
| 9 | El asistente no tiene conexión | ❌ No se verificó que el pase se pueda mostrar sin red en el teléfono del asistente. Del lado de la puerta, `credentialCache.js` muestra la última verificación conocida, marcada como diferida y sin autorizar | Runbook §3: pedir que lleven el pase descargado o en captura |
| 10 | El operador pierde Internet durante la validación | ✅ El resultado queda "incierto" y no se da como rechazo; el reintento resuelve | `securityStationReplay.test.js` |
| 11 | El servidor confirma pero el cliente pierde la respuesta | ✅ El reintento del mismo puesto muestra "ingresó" | B-P1-1, `securityStationReplay`, `api.doorPrivacyRoutes` |
| 12 | El operador reintenta una operación ya confirmada | ✅ No hay segundo ingreso; el estado se informa bien | Ídem 11 y 1 |
| 13 | El servidor se reinicia en medio de una operación crítica | 🟡 Cada operación crítica es una sola RPC transaccional: se completa entera o no se completa. Las órdenes son idempotentes por clave | Funciones SQL, `concurrencyGuards` |
| 14 | Latencia alta en la base | ✅ Supabase corta a los 20 s (antes no cortaba). Prisma tiene `pool_timeout` de 15 s | `supabaseAdminTimeout.test.js` |
| 15 | La base no está disponible un rato | 🟡 `/ready` responde 503. El scanner del panel y el puesto de seguridad siguen con su lista offline (el puesto pasa a offline 30 s después de un "sin respuesta"). Sin señal, solo el QR: el código dictado no se valida | Runbook §3 |
| 16 | Mercado Pago no responde | 🟡 La orden queda pendiente. La recuperan los jobs diarios `payment-recovery` y `payment-revalidation` o, en el momento, los botones Revalidar/Recuperar del panel | `paymentRecoveryWorkflow`, runbook |
| 17 | Webhook duplicado | ✅ Se deduplica. La IPN sobre un evento ya procesado se reprocesa (por si trae un reembolso) | `mercadoPagoWebhook.integration`, `mercadoPagoIpnWebhook` |
| 18 | Webhooks desordenados | 🟡 Se consulta el estado vigente del pago a MP, en vez de confiar en el cuerpo de la notificación, así que el orden de llegada no decide | `paymentWorkflow` |
| 19 | Pago aprobado y falla la emisión de la entrada | 🟡 La acreditación es atómica en SQL; si falla, el evento queda sin procesar y lo toma la recuperación. ⚠️ El caso de la orden vencida es A-P1-2 | Decisión pendiente |
| 20 | Compra confirmada y falla el correo | 🟡 La compra no se revierte. El pase está en la cuenta y se reenvía desde el panel | D-P1-2 |
| 21 | Falla la generación de la imagen QR | 🟡 Hay tres respaldos: QR de marca con timeout, PNG plano y SVG. Si los tres fallan, se limpia la caché para reintentar, y queda el código manual. El respaldo no tiene test propio | `credentialQr.js` |
| 22 | Muchos compradores van por la última entrada | ✅ Se vende una | `concurrencyGuards`: 6 compras con cupo 1 → 1×201, 5×409 (PLU04); 4 atletas con cupo 1 → 1×201 |
| 23 | Credencial revocada durante el ingreso | 🟡 Con conexión se valida en el momento del escaneo. ⚠️ Offline, ver 5 | — |
| 24 | Un administrador pierde la sesión | 🟡 401 y vuelve al login. No hay pérdida de datos del servidor | — |
| 25 | Un operador pierde permisos durante el evento | 🟡 Las cuentas de puerta no usan caché de sesión: el próximo pedido ya falla. El resto del staff, hasta el TTL de la caché | `SECURITY.md` §4 |
| 26 | Pico repentino de tráfico | ⚠️ Hay limitadores y `/ready` con caché. **No se hizo prueba de carga**. Techo conocido: 15 slots de Session mode en el pooler (Nano) | §5 |
| 27 | Cae un servicio secundario | 🟡 Brevo tiene timeout de 6 s y no bloquea la compra. Si cae Realtime, queda el polling con ETag | — |
| 28 | Se pierde la conexión de tiempo real | 🟡 El polling con ETag sostiene la sincronización | Credenciales en vivo |
| 29 | Eventos de sincronización duplicados | 🟡 Cada evento dispara una relectura idempotente (ETag); no aplica deltas | — |
| 30 | Un dispositivo se queda sin batería | 🟡 Los ingresos ya registrados están en el servidor. La cola offline del panel (IndexedDB) sobrevive al reinicio. ⚠️ Lo que no se sincronizó queda solo en ese teléfono | Runbook §3 |
| 31 | Código manipulado | ✅ Token inexistente → no encontrado; los códigos se normalizan | `api.doorPrivacyRoutes` |
| 32 | Intentar adivinar códigos manuales | ✅ 90 códigos/min (puesto incluido), 120 logins/15 min por IP y 31⁶ combinaciones contra 50 vigentes como máximo | B-P3-2 |
| 33 | Acceder a recursos de otro usuario | ✅ Se cerró el IDOR por grants viejos | `api.events`, `securityUserLifecycleOrphanGrants` |
| 34 | Reemitir una credencial revocada | 🟡 Reactivar una orden (`staff_reinstate_ticket_order`) reusa el mismo QR, vuelve a validar el cupo y conserva los ingresos previos, así que no habilita un segundo ingreso en la misma ventana. ⚠️ Offline, ver B-P3-5 | Función SQL |
| 35 | Reembolso concurrente con una validación | 🟡 Quedan en serie. El check-in bloquea la fila de la entrada (`lock_ticket_bundle`) y recién después lee su estado; el reembolso escribe esas mismas filas. Si el reembolso va primero, el check-in ve `cancelada` (PLU05); si va segundo, cancela una entrada ya usada | Funciones SQL |
| 36 | Cambiar la capacidad de un evento con ventas | 🟡 La capacidad se valida solo al vender. Bajarla por debajo de lo vendido no revoca nada y cierra las ventas nuevas. ⚠️ El panel no avisa que quedó por debajo | `assert_ticket_capacity` |
| 37 | Relojes desfasados entre dispositivos | 🟡 Manda el reloj del servidor: ventanas en `America/Argentina/Buenos_Aires` en SQL y `serverNow` en el replay | `doorClock.js`, `event_competitor_door_window` |
| 38 | Retomar una operación pendiente después de un reinicio | 🟡 La duda del puesto sobrevive a recargar la pestaña (`sessionStorage`, huella del código y la misma clave) durante 2 minutos, pero no a cerrar el navegador. Pasado eso, el reescaneo muestra "ya usada", con hora y puerta | B-P1-1 |
| 39 | Varios operadores se desconectan a la vez | ⚠️ Cada uno trabaja con su lista offline. Una misma entrada puede entrar en dos puestos offline distintos y se detecta recién al sincronizar | B-P2-4 |
| 40 | Restauración de emergencia | ❌ No ensayada. El procedimiento está en el runbook §6; los backups se verifican en el checklist | D-P2-5 |

---

## 4. Concurrencia e idempotencia: evidencia

`tests/integration/concurrencyGuards.integration.test.js` corre contra
Postgres real (Supabase local con todas las migraciones del repo). Pasó
cuatro veces seguidas.

| Carrera | Resultado esperado y obtenido |
|---|---|
| 8 escaneos simultáneos de la misma entrada en el panel | `{200: 1, 409: 7}`, todos PLU06, 1 fila en `check_ins` |
| QR, código manual y QR en tres cuentas de puerta | 1 `checked_in` y 2 `already_used`. Al reescanear, `byCurrentAccount` es verdadero solo para el ganador |
| 6 compras simultáneas con cupo 1 | `{201: 1, 409: 5}` (PLU04), 1 entrada emitida |
| 4 inscripciones de atletas con cupo 1 | `{201: 1, 409: 3}` |
| Misma clave de idempotencia ×3 a la vez, más una tardía | 4×201, la misma orden y 1 entrada |
| Misma clave con otro token de comprador | 400, sin orden |

**Mecanismos:**

- `lock_ticket_bundle FOR UPDATE` más el índice único
  `(ticket_id, access_window_key)` para el ingreso;
- `create_ticket_order_v3` bloquea `events FOR UPDATE` para el cupo;
- índice único `ticket_orders.idempotency_key` más el reintento en Node ante
  la colisión.

---

## 5. Rendimiento y límites conocidos

**No se hizo prueba de carga.** Los números de esta sección son de
configuración, no medidos bajo estrés.

- **Vercel**: una sola función Express, `maxDuration` de 60 s, región `gru1`.
- **Prisma**: `connection_limit=1` y `pool_timeout=15` por instancia.
- **Supabase Nano**:
  - 15 slots de Session mode en el pooler para todo el proyecto;
  - la RAM que muestra el dashboard es piso de plataforma.
- **Timeouts**:
  - Supabase: 20 s por pedido;
  - Brevo dentro del request: 6 s, un intento.
- **Límites**:
  - códigos de puerta: 90/min;
  - login de puerta: 120 cada 15 min por IP, en un balde propio.
- **Seguir de cerca el día del torneo**: los slots del pooler. Si `/ready` da
  503 de forma intermitente con la base sana, es saturación.

---

## 6. Testing: resultado real

Corrida del 05/12/2026 sobre el árbol de trabajo, sin commitear:

| Suite | Comando | Resultado |
|---|---|---|
| Lint | `npm run lint` | exit 0; solo los warnings preexistentes |
| Unit | `npx vitest run --project default` | 768 archivos: 6.760 pasan y 1 se saltea |
| Storybook | `npx vitest run --project storybook` | 160 archivos: 595 pasan |
| Integración | contra Supabase local aislado, sin leer el `.env` real | 33 archivos: 130 pasan |
| Build | `npm run build` | exit 0 |
| Espacios | `git diff --check` | limpio |

**Tests nuevos de esta auditoría:**

- `concurrencyGuards.integration`
- `ticketOrderIdempotencyRace`
- `securityStationReplay`
- `supabaseAdminTimeout`
- `securityUserLifecycleOrphanGrants`
- `paymentSearchFilterInjection`
- `ticketLateApprovalCapacity.integration`
- `registrationRetryAfterLastSlot.integration`
- `paymentLateApprovalNeedsRefund`
- `healthReadyConfig`
- casos sumados en:
  - `mercadoPagoIpnWebhook`
  - `api.doorPrivacyRoutes`
  - `api.events`
  - `ticketWindowForCheckIn`

**Tests de integración viejos.** Siete estaban en rojo por endurecimientos
intencionales de esta misma rama, no por bugs:

- cuentas de puerta deny-by-default;
- el login de puerta valida el evento;
- `seguridad_plu_arg` solo puede usar las rutas del puesto;
- la respuesta de la orden ya no trae `qr_token`;
- la IPN exige un id numérico;
- la ventana de puerta del competidor.

Se actualizaron para probar el comportamiento vigente.
