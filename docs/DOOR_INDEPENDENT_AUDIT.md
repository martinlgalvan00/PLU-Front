# Auditoría independiente de la puerta — 09/12/2026

Segunda revisión del sistema de entradas, QR, códigos dictados, acreditación y
sincronización sin señal, hecha sin dar por buenas las conclusiones de
[`QR_LIFECYCLE_AUDIT.md`](./QR_LIFECYCLE_AUDIT.md) (08/12) ni de
[`ACCREDITATION_PHASE04_AUDIT.md`](./ACCREDITATION_PHASE04_AUDIT.md). Los
números y comandos de cada corrida están en
[`DOOR_AUDIT_TEST_RESULTS.md`](./DOOR_AUDIT_TEST_RESULTS.md).

## 0. Veredicto

**CONDITIONALLY READY.** No encontré ninguna forma de que dos pedidos
coordinados por el servidor produzcan dos ingresos del mismo derecho: en todas
las corridas (hasta 1.000 pedidos simultáneos sobre una entrada, 5.000
asistentes simulados, reinicio de Postgres en plena carga) quedó una fila por
derecho. Sí encontré diez defectos que la auditoría anterior no había
detectado o había subestimado; nueve están corregidos en la rama
`audit/puerta-independiente` con su prueba de regresión, y uno necesita una
decisión de producto.

**Actualización del 09/12 a la noche:** las migraciones `20280116100000` y
`20280116110000` se aplicaron en la base hosteada con el OK del responsable
(cada una en su transacción, registradas en el historial; verificado después
que el cuerpo de las dos funciones es el de la migración y que firma,
`security definer` y permisos no cambiaron). A-01 y A-03 quedan cerrados en
producción. El código de esta rama **todavía no**: producción corre `main`.

Lo que falta para pasar a READY WITH KNOWN LIMITATIONS:

1. Llevar el código de esta rama a `main` (PR a `dev` y después el release).
   Hasta entonces siguen vivos en producción A-02, A-04, A-06, A-07, A-08 y
   A-09.
2. Cumplir la mitigación operativa de A-05 (decidido el 09/12: runbook ahora,
   código después del torneo): ninguna cuenta sin zona escaneando en la puerta
   general.
3. Probar el escáner en los teléfonos reales del torneo. Acá no se probó
   ninguna cámara ni dispositivo físico.
4. Cargar en Vercel la variable que le falta a producción y redesplegar: el
   chequeo de solo lectura del 09/12 dio `/api/ready` en 503 y las tareas
   programadas sin secreto (`DOOR_AUDIT_TEST_RESULTS.md` §10.5).
4. Integrar con la rama `feat/seguridad-dias-y-pareja`, que tiene sin commitear
   la migración `20280115100000` (ya aplicada en la hosteada) y el cierre de H2.

No declaro el sistema libre de errores. La capacidad medida es la de una
máquina local con Docker, no la de Vercel + Supabase Nano.

## 1. Alcance y método

- **Entorno:** worktree `PLU-Front-audit-indep` sobre `origin/dev` `5ca8e1e9`;
  Supabase local propio (`plu-audit-indep`, Postgres 17, las 358 migraciones +
  seed + las dos nuevas), levantado desde cero con `db reset`. Sin `.env`:
  ninguna prueba tocó la base hosteada ni Mercado Pago. Datos sintéticos.
- **Camino auditado:** el que corre en producción. Motor de acreditación
  apagado (`staff_check_in_ticket` directo) y firma PT1 apagada. La evidencia
  de carga previa (`ACCREDITATION_ENGINE.md`) es del motor, que no está
  encendido.
- **Revisión por áreas con agentes independientes** (SQL y transacciones,
  códigos dictados, cola sin señal, autorización, criptografía/QR/PDF, calidad
  de los tests). Cada hallazgo que figura como corregido lo reproduje yo antes
  de tocar código. Los que figuran como "relevado" son lectura de código de un
  agente que no ejecuté.
- **E2E:** los seis specs de la puerta corrieron en Chromium contra el stack
  aislado: 16 pasan y 3 fallan por un selector viejo de la confirmación de
  compra, ajeno a esta rama (lo corrige el PR #163).
- **No se hizo:** cámaras ni teléfonos reales; otros navegadores; pruebas
  contra Vercel o la base hosteada; restauración de un backup; verificación de
  variables de producción.

## 2. Afirmaciones de la auditoría anterior, contrastadas

| Afirmación (08/12) | Resultado |
|---|---|
| I1: un derecho no se consume más veces de las adquiridas | **Confirmada** con concurrencia real por HTTP y por RPC (§5 de resultados). |
| I2: evidencia `ticket_first_entry_day_flow.sql` | **La prueba fallaba.** Esperaba `PLU05` y la RPC responde `PLU14` desde `20271220100000`; no corre en CI, nadie lo vio. Corregida y sumada a CI. |
| I4: "regenerar rota el token, no agrega derechos" | **Incompleta.** Rotaba el QR pero no el código dictado, que va impreso bajo el QR: la copia vieja seguía entrando (A-01). |
| I6: la acreditación manual no evade controles (parcial: planilla en papel sin zona) | **Más amplio de lo descrito.** Cualquier escáner sin zona —panel, cuenta de Seguridad sin zona, planilla— saltea la regla de una persona por juego (A-05). |
| I7: reintento ≠ operación nueva (heurística por cuenta) | **La heurística escondía dobles ingresos** entre dos teléfonos con la misma cuenta (A-04). |
| I11 / H4: reembolso con otro pago pendiente, "Media, abierto" | **Reproducido: la puerta admite.** Lo clasifico P0 por definición. Corregido (A-03). |
| H3: el ingreso forzado no traba el día, "abierto" | **Ya cerrado** por `20280115100000` (aplicada en la hosteada, archivo sin commitear). El documento quedó viejo. |
| H9: `POST /checkin/by-ticket/:id` sin implementar, "Baja: solo con la lista v2, sin aplicar" | **La premisa cambió:** la lista v2 está aplicada. Los ingresos por fila guardados sin señal en el panel se perdían al sincronizar (A-02). |
| H11: funciones legacy revocadas con `20280103` | **Confirmada** en la base migrada: `service_role`, `anon` y `authenticated` sin `execute`. |
| H2: offline cruzando medianoche | **Sigue abierto en `dev`/`main`:** `staff_lock_ticket_day_from_paper` no tiene quién lo llame (el llamador vive sin commitear en la otra rama). |
| Fila 34: "no hay p95 medido del check-in" | Medido ahora por el camino de producción (§6 de resultados). |
| "0 deadlocks" (`ACCREDITATION_PHASE04_AUDIT.md`) | **No demostrable** con lo guardado: no hay salida de las corridas. En las mías no hubo ninguno, pero el orden de locks entre el ingreso y los escritores de varias filas no está probado (abierto, P3). |

Pruebas que pasaban por el motivo equivocado:

- `tests/offlineCheckinSync.test.js` mockeaba `checkInTicketById` con `{}`: la
  ruta del servidor no existía y el test seguía verde.
- `tests/doorCodeAttempts.test.js` afirmaba que "un acierto la suelta", que es
  justo la evasión (A-08).
- `tests/integration/eventCommandCenter` y `e2e/ticket-credentials.spec.js`
  codificaban la regla vieja del juego: con `20280115100000` aplicada dejan CI
  en rojo. Corregidos para valer con ambas reglas.
- La integración corre con `retry: 2` en CI (`vitest.config.js:69`): una
  carrera que falla una vez de tres pasa. La suite nueva fija `retry: 0`.
- Los tests de PT1 y de `/orders/lookup` usan repositorio mockeado: el
  comodín del mail (A-07) no podía aparecer.

## 3. Hallazgos corregidos

Severidad según la definición del pedido: P0 = permite un ingreso no
autorizado o un canje duplicado definitivo. Estado "corregido" significa
corregido **en esta rama y verificado en la base aislada**, no desplegado.

### A-01 · P0 · Reemitir no revocaba el código dictado

- **Componente:** RPC `staff_reissue_ticket_credential`
  (`20280101100000_ticket_signed_credentials.sql`).
- **Descripción:** la reemisión con rotación cambiaba `qr_token` y dejaba
  `gate_code`. El código `XXX-XXX` va impreso bajo el QR en el PDF y en el pase.
- **Causa raíz:** el `UPDATE` no tocaba `gate_code` y el trigger que lo asigna
  es solo `before insert`.
- **Condiciones:** alguien conserva una copia de la entrada; un admin reemite;
  la copia se dicta en un puesto con señal.
- **Reproducción / evidencia:** `supabase/tests/ticket_reissue_rotates_gate_code.sql`
  falla antes de la migración (el código viejo **entra** y el QR nuevo del
  titular recibe `PLU06`) y pasa después.
- **Impacto:** entra quien no debe y el titular queda afuera, en el único caso
  para el que existe la reemisión.
- **Solución:** `20280116100000_ticket_reissue_rotates_gate_code.sql` rota el
  código junto con el token y lo deja asentado en la auditoría
  (`gateCodeRotated`), sin guardar los códigos.
- **Regresión:** el SQL anterior (en CI) y
  `doorAdversarial.integration` ("baja y reemisión contra un ingreso en
  vuelo": el código viejo responde `not_found`).
- **Estado:** corregido y **aplicado en la hosteada el 09/12/2026**.
- **Riesgo residual:** un PDF ya descargado muestra el código viejo; el
  titular tiene que bajar el nuevo.

### A-02 · P1 · El ingreso por fila guardado sin señal se perdía

- **Componente:** `server/routes/tickets.js`, `src/services/ticketApi.js:611`,
  `src/services/offlineCheckinSync.js`.
- **Descripción:** el panel, sin señal, admite por nombre o DNI una fila de la
  lista v2 (que no trae el token) y la encola con el id de la entrada. Al
  sincronizar llamaba a `POST /checkin/by-ticket/:ticketId`, que nunca
  existió: 404, y la cola cerraba el ingreso como "entrada no encontrada".
- **Causa raíz:** cliente agregado en #80 sin su ruta; el test la mockeaba.
- **Condiciones:** escáner del panel (no el puesto de Seguridad), lista v2,
  ingreso por búsqueda sin señal.
- **Impacto:** la persona pasó y el servidor no lo sabe: su QR y su código
  siguen sirviendo y el aforo cuenta de menos.
- **Solución:** la ruta, sobre el mismo handler que el escaneo
  (`panelCheckIn`): mismo guard, evento validado sobre la entrada resuelta,
  mismas reglas de pago, vigencia, zona y uso único, **sin** ingreso forzado.
  La cuenta de puesto recibe 403.
- **Regresión:** `doorAdversarial.integration` ("ingreso por fila…": una sola
  fila contra QR y código simultáneos; 401/403/404/409/400 según el caso) y la
  lista revisada de `api.eventScopeContract.test.js`.
- **Estado:** corregido.
- **Riesgo residual:** las filas que ya se hayan cerrado así en producción no
  se recuperan; no hay forma de contarlas desde el servidor.

### A-03 · P0 · Reembolso con otro pago en curso: la entrada seguía paga

- **Componente:** RPC `apply_ticket_mercado_pago_payment`
  (`20271211100000`). Es el H4 de la auditoría anterior.
- **Descripción:** con un pago aprobado y otro pendiente, reembolsar el
  aprobado deja la orden en `pendiente` (precedencia
  `aprobado > pendiente > reembolsado`) y las entradas en `pagada`.
- **Reproducción / evidencia:** `supabase/tests/ticket_refund_with_pending_payment.sql`
  falla antes (la puerta admite) y pasa después (`PLU05`, sin fila).
- **Impacto:** se entra con plata devuelta hasta que el otro pago vence.
- **Solución:** `20280116110000_ticket_refund_with_pending_payment.sql`: en esa
  rama las entradas vuelven a `pendiente_pago`; si el pago pendiente se
  aprueba, vuelven a `pagada`. El resto de la función es idéntico.
- **Regresión:** el SQL anterior, en CI (6 pasos, incluye reembolso duplicado
  y pago pendiente tardío).
- **Estado:** corregido y **aplicado en la hosteada el 09/12/2026**.
- **Riesgo residual:** `reembolsado → aprobado` sigue permitido (P3).

### A-04 · P1 · Doble ingreso sin señal escondido como "sincronizado"

- **Componente:** `src/services/offlineCheckinSync.js:183`.
- **Descripción:** un `PLU06` cuyo ingreso previo era "de esta cuenta" se
  tomaba siempre como la propia respuesta perdida. El servidor identifica la
  cuenta, no el teléfono: con una cuenta en dos teléfonos, el segundo ingreso
  de la misma captura se cerraba como sincronizado, sin conflicto.
- **Solución:** solo cuenta como propio si la hora del ingreso previo cae
  ±60 s del escaneo o dentro de la ventana de los envíos sin respuesta de este
  teléfono (`firstSentAt`/`lastSentAt`). Fuera de eso va a "Para revisar".
- **Regresión:** tres casos en `tests/offlineCheckinSync.test.js`.
- **Estado:** corregido en el cliente.
- **Riesgo residual:** dentro de esos 60 s sigue sin verse. La corrección de
  fondo es que el servidor identifique la operación (motor de acreditación) o
  el dispositivo. Mitigación vigente: una cuenta por teléfono.

### A-06 · P1 · Un QR con el texto `PT1:A` sacaba al puesto del modo en línea

- **Componente:** `src/pages/SecurityStationPage.jsx`,
  `ticketCredentialService.js:133`.
- **Descripción:** sin claves de firma (producción hoy), cualquier texto
  `PT<n>:…` devuelve 503. El puesto trataba todo lo que no fuera 400/429 como
  "sin respuesta" y quedaba 30 s validando contra la lista local, sin ver los
  ingresos de las otras puertas.
- **Condiciones:** dos personas con la misma captura y dos puestos; una
  muestra primero un QR `PT1:A`.
- **Evidencia:** contra el servidor real, `POST /checkin/station` con
  `PT1:A` responde 503 `TICKET_CREDENTIAL_UNAVAILABLE`, y el parser del
  cliente lo envía como credencial firmada. El paso siguiente (30 s en modo
  lista) es lectura de código: **no hay ningún test que renderice el puesto**.
- **Solución:** `stationFailureIsOutage`: esa respuesta depende de lo
  escaneado y no deja el puesto en modo lista.
- **Regresión:** `tests/securityStationReplay.test.js` (la función) y
  `doorAdversarial.integration` ("lo escaneado no puede sacar al puesto del
  modo en línea": la respuesta real del servidor no cuenta como caída). Falta
  un test de render de la página.
- **Estado:** corregido en el cliente.
- **Riesgo residual:** cualquier otro 5xx provocado por el contenido
  escaneado tendría el mismo efecto; no encontré otro.

### A-07 · P2 · El mail del comprador se comparaba con comodines

- **Componente:** `server/modules/ticketing/supabaseTicketRepository.js`
  (cuatro consultas).
- **Descripción:** `ilike('buyer_email', mail)` usa el mail como patrón y `_`
  es comodín. La cuenta `ana_perez@…` veía en "Mis entradas" la compra sin
  dueño de `ana.perez@…`, con sus QR; en la consulta pública el mail dejaba de
  ser un segundo factor.
- **Evidencia:** reproducido contra Postgres real: `/orders/lookup` devolvía
  200 con `ana_perez@plu.test` para la orden de `ana.perez@plu.test`.
- **Solución:** `exactEmailPattern` escapa `\`, `%` y `_`.
- **Regresión:** `doorAdversarial.integration` ("la compra de otro no se abre
  con un mail parecido") y `tests/accountTicketRepository.test.js`.
- **Estado:** corregido.

### A-08 · P2 · El freno del código dictado se evadía alternando un código válido

- **Componente:** `server/lib/doorCodeAttempts.js`.
- **Descripción:** cada acierto perdonaba un fallo: alternando el código de
  una entrada propia con cada intento, 5.000 fallos seguidos no trababan nunca.
- **Solución:** el acierto no perdona; los fallos vencen solos al minuto.
- **Regresión:** `tests/doorCodeAttempts.test.js`.
- **Estado:** corregido.
- **Riesgo residual:** el freno vive en la memoria de cada instancia; el
  límite de 90/min por cuenta no cubre `/checkin/preview` ni
  `/checkin/:qrToken` (techo real ~180/min por cuenta). Con 887 millones de
  códigos, adivinar uno sigue fuera de alcance.

### A-09 · P3 · `doble constructor` rompía el parser del código dictado

- **Componente:** `src/lib/doorSpokenCode.js`. Tablas de palabras como
  objetos comunes: `SPOKEN['constructor']` es `Object`. `TypeError` en el
  cliente y 500 en `POST /checkin/station`.
- **Solución:** tablas sin prototipo. **Regresión:** `tests/doorSpokenCode.test.js`.

### A-10 · P2 · Las reglas de la puerta en SQL no corrían en CI

- **Descripción:** de los flujos SQL de la puerta solo corría
  `athlete_gate_code_flow`. Uno estaba roto (I2) y dos tests codificaban la
  regla vieja del juego.
- **Solución:** paso "Door SQL flows" en `.github/workflows/ci.yml` con ocho
  flujos; tests corregidos.
- **Riesgo residual:** `retry: 2` en la integración de CI.

## 4. Hallazgos abiertos

| Id | Sev. | Qué | Verificación | Propuesta |
|---|---|---|---|---|
| A-05 | P1 (P0 si la puerta general opera con un escáner sin zona) | "Una persona por juego" y "zona equivocada" solo se evalúan si el escáner tiene zona. Con el panel, una cuenta de Seguridad sin zona o la planilla (`zoneScope=null`), el QR de ENTRENADOR entra después del de Espectador: dos personas con un pase | Reproducido en SQL con rollback (dos filas para un juego) | Decisión de producto: tratar al escáner sin zona como puerta general, o rechazarlo. **Decidido el 09/12:** para el Pitbull se cubre con el runbook (toda cuenta de la puerta general con su zona asignada, §1) y el cambio en la función de ingreso queda para después del 13/12 |
| O-01 | P2 | `/checkin/station/sync` devolvía la fila cruda de la RPC (DNI, `qr_token`, `gate_code`) a la cuenta de puesto, que en la ruta en vivo no los recibe | Reproducido contra Postgres real (la respuesta traía `ticket`) | **Corregido el 09/12:** la sincronización del puesto responde solo con la fila del ingreso (`stationSyncBody`). Las rutas del panel no cambian: esa cuenta ya ve la entrada |
| O-02 | P2 | H2: el ingreso sin señal del día 1 sincronizado después de medianoche se cierra en el cliente y la entrada de 1 día no queda trabada | Sin llamador en `dev` | Integrar la otra rama |
| O-03 | P2 | Puesto bloqueado al cerrar el evento con cola pendiente: el 410 agota los reintentos y esos ingresos no llegan nunca | Relevado | Permitir sincronizar después del cierre. **No se toca antes del 13/12:** junto con O-02 exige que el ingreso se acredite con la jornada del escaneo, y eso vive en la función de ingreso (`staff_check_in_ticket`), que quedó congelada. Mientras tanto, regla del runbook: cada puesto en 0 pendientes antes de la medianoche |
| O-04 | P2 | La cola daba por sincronizado cualquier 2xx, y cerraba con 404/409 sin cuerpo | Reproducido con tests (12 fallaban antes) | **Corregido el 09/12:** la cola exige la fila del ingreso (`checkIn.id`) y solo toma como veredicto un 404/409 con código de la API; lo demás se reintenta y, agotado, queda en la cola a la vista |
| O-05 | P2 | Dos pestañas del mismo puesto se pisan la cola | **Hallazgo retirado el 09/12: era un error de este informe.** El vaciado ya corre bajo `navigator.locks` desde el 06/12 (#73) y relee la cola al tomar el candado | Nada que corregir. Quedó fijado con `tests/offlineCheckinSyncTabs.test.js` (dos instancias del módulo sobre la misma cola: con candado cada ingreso sale una vez; sin candado, dos) |
| O-06 | P2 | Al llegar la lista v2 cambia la clave local (token → huella) y un ingreso ya hecho en ese teléfono deja de reconocerse | Reproducido por el agente con módulos reales | Migrar las claves al bajar la lista |
| O-07 | P2 | El límite de 900 pedidos/5 min es por cuenta: varios teléfonos con una cuenta se bloquean entre sí y el 429 manda el puesto a la lista | Leído; en la simulación apareció con códigos dictados | Límite por sesión. **Revisado el 09/12, sin cambio de código:** un puesto a ritmo máximo gasta ~45 % del cupo (27 escaneos/min × 3 pedidos), así que dos teléfonos con la misma cuenta lo agotan; contar por sesión le daría un cupo nuevo a cada login de una cuenta comprometida. Se resuelve operando una cuenta por teléfono (runbook §1) |
| O-08 | P2 | El código de acceso de Seguridad solo se frena por IP (120/15 min) | Relevado | Contador por evento. **Revisado el 09/12, sin cambio de código:** el código tiene ~8,9e8 valores y cada fallo queda auditado (`auth.login_failed`, `security_gate`); un bloqueo por evento le permitiría a cualquiera dejar a los guardias sin poder entrar con unos cientos de pedidos. Pendiente como alerta sobre esos fallos, no como bloqueo |
| O-09 | P2 | Fuera de la puerta: export legado sin auditoría ni evento obligatorio; `credential_token` del atleta legible con permiso de lectura | Relevado | Ver informe de autorización |
| O-10 | P3 | Planilla en papel solo pide `admin.checkin.audit`; la telemetría declarada por el cliente (`checked_in`) cuenta en el informe; el rótulo de puerta lo elige el cliente si no hay zona; credenciales en el path quedan en logs; renovar un acceso vencido no revoca sesiones | Relevado | — |
| O-11 | P3 | Unicidad del código entre entradas y atletas solo por chequeo previo; 384 códigos del generador parecen número de socio; orden de locks sin probar; sin `lock_timeout` en el camino legacy; `outcome ??= 'checked_in'` ante una RPC vacía | Parcial | — |
| O-12 | P3 | Solo con PT1 encendido: escrituras no canónicas aceptadas, reloj inválido falla abierto, entorno y emisor fuera de la firma, claves públicas del puesto sin fijar | Ejecutado sobre funciones puras | Antes de encender PT1 |

## 5. Garantías por modalidad

| Modalidad | Se mantiene | Se pierde |
|---|---|---|
| En línea | Uso único por derecho y jornada (índice único + lock), pago, vigencia, evento, zona, revocación al instante | — |
| Respuesta perdida | El reintento no duplica; lo guardado sin respuesta vuelve como "ya usada" | Con el motor apagado, "fue mi propio ingreso" es una heurística por cuenta y hora |
| Un puesto sin señal | Lo escaneado se valida contra la lista de ese teléfono y queda en cola durable | Cancelaciones, reemisiones e ingresos posteriores a la última lista; códigos dictados |
| Varios puestos sin señal | Nada global | La misma entrada puede entrar en cada uno. Se detecta al sincronizar: es **un conflicto, no un rechazo** |

El "Pasa · guardado sin señal" es un ingreso provisional. No hay autoridad
local (servidor en LAN): con corte largo, la única defensa contra el
duplicado es partir las entradas por puerta o el listado en papel
(`PLAN_B_PUERTA.md`).

## 6. Requisitos antes de desplegar

1. Hecho el 09/12: `20280116100000` y `20280116110000` aplicadas en la
   hosteada. Se revierten volviendo a aplicar la definición anterior de cada
   función (`20280101100000` y `20271211100000`) y borrando su fila del
   historial. `supabase db push` no sirve contra esa base: su historial tiene
   ocho versiones (`20261116135840`…) que el repo no tiene.
2. PR de esta rama a `dev` y release a `main`, coordinado con
   `feat/seguridad-dias-y-pareja` (toca `tickets.js` y `ci.yml`).
3. Runbook §1: zona asignada en cada cuenta de la puerta general.
4. Ensayo en los teléfonos reales: cámara, linterna, lectura del QR en
   pantalla y en papel, una jornada con la pestaña abierta.
5. Variables de producción (`CRON_SECRET`, claves) y restauración de backup:
   sin verificar en esta auditoría.
