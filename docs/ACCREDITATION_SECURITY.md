# Acreditación, QR y seguridad del operativo

Documento maestro del sistema de ingreso de PLU ARG. Junta la auditoría, la
arquitectura, el modelo de amenazas, los resultados medidos y la matriz de
trazabilidad contra el pedido "Enterprise-grade event security, QR validation
& accreditation system" (06/12/2026).

Estado (11/12/2026): integrado en `dev` y en `main` (PR #211). Escrito el
06/12 en la rama `integrar/seguridad-eventos`; las mediciones de §6 y §12 son
de entonces y no se repitieron contra la base hosteada ni contra Vercel. Lo
operativo de la puerta, verificado contra el código del 11/12, está en
[`PROTOCOLO_PUERTA.md`](./PROTOCOLO_PUERTA.md).

| Tema | Documento |
|---|---|
| Hallazgos de producción, escenarios de falla 1-40 | [`PRODUCTION_READINESS.md`](./PRODUCTION_READINESS.md) |
| Operación del día y recuperación ante desastres | [`EVENT_DAY_RUNBOOK.md`](./EVENT_DAY_RUNBOOK.md) |
| Checklist previo | [`GO_LIVE_CHECKLIST.md`](./GO_LIVE_CHECKLIST.md) |
| Amenazas y hallazgos de seguridad | [`SECURITY.md`](./SECURITY.md) §1b-§1c |
| Entradas con varios QR (juego, día trabado) | [`TICKET_MULTI_QR.md`](./TICKET_MULTI_QR.md) |
| Certificados, sellos, listados y exportaciones (§14-§18 del pedido) | [`OFFICIAL_DOCUMENTS.md`](./OFFICIAL_DOCUMENTS.md) |
| QR firmado de entradas (Ed25519), claves, manifiesto offline (fase 02) | [`TICKET_CREDENTIALS.md`](./TICKET_CREDENTIALS.md) |

**Fecha real que manda las decisiones:** el Pitbull Classic es el 12 y 13/12/2026,
a seis días de este documento. Todo lo que sigue prioriza no romper lo que ya
funciona (§32 del pedido: no desplegar cambios críticos sin verificar antes del
operativo).

---

## 1. Auditoría: qué hay y qué se conserva

El sistema ya cubre el núcleo del pedido. No hacía falta reemplazarlo, sino
medirlo y cerrar huecos.

| Componente | Dónde | Veredicto |
|---|---|---|
| Ingreso atómico | `staff_check_in_ticket` / `staff_check_in_registration` (SQL): `lock_ticket_bundle FOR UPDATE` + índice único `(ticket_id, access_window_key)` | **Conservar.** Medido: 1.000 escaneos simultáneos → 1 fila (§6) |
| Idempotencia de compra | índice único `ticket_orders.idempotency_key` + reintento en Node | Conservar |
| Respuesta perdida en el puesto | `resolveStationReplay` (B-P1-1) | **Extendido**: ahora sobrevive a recargar la pestaña (§5.3) |
| Puesto de Seguridad | `/evento/:slug/seguridad` → `SecurityStationPage` + `POST /checkin/station` | Conservar. **Con modo offline** desde el 06/12 (decisión del usuario, §4.1) |
| Escáner del panel con offline | `CheckInAppPage`, `offlineCheckinDb.js` (IndexedDB), cola con `clientId`, allowlist con sello | Conservar |
| Reloj de la puerta | `doorClock.js`: offset contra el servidor, persistido 48 h | Conservar |
| Privacidad del QR | token opaco; RPC pública sin DNI/foto; PII solo por la vía de staff acotada al evento | Conservar |
| Telemetría de escaneos | `checkin_scan_events` (`device_id`, `client_id`, `offline`, huella del QR, nunca el token) | Conservar; ahora alimenta el Command Center |
| Informe de escaneos | `staff_get_event_scan_error_report` | Conservar |
| Panel de comando en vivo | — | **Nuevo** (§7) |
| Prueba de carga | — | **Nueva** (§6), `scripts/load/` |
| Edge server en LAN (modo B) | — | **No se construye** (§4) |
| Firma asimétrica del QR | `shared/ticketCredential*.js`, `server/modules/ticketCredentials/` | **Nuevo, aditivo y apagado por defecto** (§3, fase 02) |

---

## 2. Arquitectura

```mermaid
flowchart LR
  subgraph Puerta
    ST[Puesto de Seguridad<br/>SecurityStationPage<br/>online + offline]
    SC[Escáner del panel<br/>CheckInAppPage<br/>online + offline]
    IDB[(IndexedDB<br/>allowlist + cola)]
    SC --- IDB
  end
  subgraph Vercel
    API[Express /api/tickets<br/>guards + limitadores]
  end
  subgraph Supabase
    REST[PostgREST]
    PG[(Postgres<br/>fuente de verdad)]
    RT[Realtime]
  end
  CC[Command Center<br/>panel admin] -->|GET command-center| API
  ST -->|POST checkin/station| API
  SC -->|POST checkin/:token<br/>scan-events| API
  SC -->|GET allowlist con ETag| API
  API --> REST --> PG
  PG -->|triggers checkin-changed| RT
  RT -.aviso sin datos.-> SC
  RT -.aviso sin datos.-> CC
```

La autoridad es una sola: Postgres. Ni la caché, ni Realtime, ni el cliente
deciden un ingreso. Realtime solo avisa "algo cambió" y cada pantalla relee
por la API con sus permisos.

### 2.1 Escaneo online en el puesto

```mermaid
sequenceDiagram
  autonumber
  participant O as Operador
  participant P as Puesto
  participant A as API
  participant D as Postgres
  O->>P: escanea QR o tipea código
  P->>A: POST /checkin/station {mode: preview}
  A-->>P: persona (identified) o rechazo
  P-->>O: ficha azul "Cotejá y confirmá el ingreso"
  O->>P: Confirmar ingreso (o No pasa → denied_by_staff)
  P->>A: POST /checkin/station {eventSlug, code}
  par en paralelo
    A->>D: evento abierto (events)
  and
    A->>D: ubicar QR + titular (tickets, una lectura)
  end
  A->>D: staff_check_in_ticket (lock del juego + insert único)
  alt primer ingreso de la jornada
    D-->>A: ingreso
    A-->>P: checked_in + persona (sin DNI)
  else ya usado
    D-->>A: PLU06
    A-->>P: already_used + {at, gate, byCurrentAccount}
  end
  Note over P: verde / rojo con texto, ícono y sonido distintos
  alt se cortó la respuesta
    P-->>O: "No pudimos confirmar el ingreso. Volvé a escanear antes de dejar pasar."
    P->>P: guarda huella del código (sessionStorage, 2 min)
    O->>P: reescanea
    P->>A: POST /checkin/station
    A-->>P: already_used, byCurrentAccount, hace segundos
    P-->>O: ámbar "Ingreso registrado hace X s" (misma cuenta y teléfono), no "Ya ingresó"
  end
```

### 2.2 Escaneo offline (escáner del panel)

```mermaid
sequenceDiagram
  participant S as Escáner
  participant L as IndexedDB
  participant A as API
  S->>L: busca el token en la allowlist sincronizada
  alt está y no tiene ingreso local
    S->>L: encola {clientId, token, offlineScannedAt}
    S-->>S: "Quedó guardado en este teléfono. El ingreso se envía cuando vuelva internet."
  else ya ingresó en este dispositivo
    S-->>S: "Ya ingresó" (duplicado local)
  end
  Note over S,A: al volver la red, al abrir la app o a mano
  S->>A: POST /checkin/:token (offlineScannedAt)
  A-->>S: ok / PLU06 / otro día → conflicto visible
```

---

## 3. QR firmado de las entradas (fase 02)

La primera versión de esta sección descartaba firmar las entradas. Las razones
eran tres: obligaba a reemitir los QR ya vendidos, el offline ya validaba
contra la lista y el QR dinámico estaba descartado. La fase 02 (06/12) resolvió
la primera sin reemitir nada, y por eso la decisión cambió:

- El QR viejo (`uuid` v4) **sigue valiendo tal cual**. El QR firmado (`PT1:`,
  Ed25519) es una segunda representación de la misma entrada. Resuelve al mismo
  `qr_token` y termina en la misma `staff_check_in_ticket`, con el mismo lock y
  el mismo índice único. No hay doble ingreso posible por tener los dos.
- Lo que suma la firma: rechazar un QR inventado o alterado **sin ir a la
  base**; verificar autenticidad sin señal aunque la entrada no esté en la
  lista (queda "auténtica, estado desconocido", a revisión y nunca verde); y la
  **lista offline firmada**, con huella del cuerpo y anti-rollback.
- Lo que no cambia: **un QR firmado tampoco evita la copia.** Contra la captura
  reenviada siguen el uso único, el cotejo de identidad y, ahora, la
  reemisión, que sube la generación y rota el token viejo.
- El QR dinámico sigue descartado.

Qué demuestra cada capa (sin mezclar):

| Pregunta | Qué la responde | Online | Offline |
|---|---|---|---|
| ¿La emitimos nosotros? (autenticidad) | legacy: token en `tickets`; PT1: firma Ed25519 | sí | legacy: contra la lista; PT1: firma local |
| ¿Es de este evento? | `event_id` (PT1: firmado adentro) | sí | sí |
| ¿Sigue vigente? (revocación) | `status`, ventana, generación de la credencial | al instante | según la última lista firmada |
| ¿Ya se usó? (consumo) | `check_ins` único por jornada | global | sólo en este dispositivo |
| ¿Es el titular? | cotejo del operador | operador | operador |

Diseño, claves, rotación, revocación, benchmarks y riesgos:
[`TICKET_CREDENTIALS.md`](./TICKET_CREDENTIALS.md). Estado: **sin claves
cargadas** (nadie recibe un PT1 hasta configurar `PLU_TICKET_SIGNING_KEYS` con
`"issue": true`). El cliente offline del puesto ya está enganchado
(`stationSignedOffline.js`, `judgeSignedTicketOffline`): verifica PT1 sin red
cuando haya claves y manifiesto firmado.

---

## 4. Modos de operación

| Modo | Estado | Detalle |
|---|---|---|
| **A. Online** | Implementado | Validación autoritativa en Postgres, duplicados globales, revocación al instante |
| **B. LAN del evento (edge server)** | **No implementado, a propósito** | Ver abajo |
| **C. Dispositivo offline** | Implementado en el escáner del panel y en el puesto de Seguridad | §4.1 |
| **D. Manual en papel** | Implementado | Listado A4 (otra sesión) + digitalización con la misma regla de ingreso (§7.1) |

**Por qué no hay modo B.** Un servidor local con autoridad propia exige
transferir la autoridad de la nube a la LAN y de vuelta sin split-brain: un
token de "líder" con vencimiento, la nube bloqueando ingresos del evento
mientras el líder local vive, y reconciliación al volver. Es un sistema
distribuido nuevo, con hardware (router, UPS, una PC) y un procedimiento que
nadie ensayó. Construirlo seis días antes del torneo agrega más riesgo del que
quita. La alternativa segura con lo que hay:

- **Particionar la puerta cuando se cae Internet**: cada puesto atiende un
  rango (por la primera letra del nombre como figura en la entrada, que es el
  corte del listado impreso, o por tipo de entrada) y el operador deriva al puesto
  que corresponde. Con particiones disjuntas, dos puestos offline no pueden
  admitir la misma entrada. Hoy es **procedimiento**, no está en el código: el
  escáner no sabe cuál es su rango.
- Si la caída es larga, pasar a papel (modo D) con un único listado activo por
  partición.

### 4.1 Modo C en el puesto de Seguridad (06/12/2026)

El usuario decidió darle modo offline al puesto, sabiendo que eso revierte la
purga de listas de `b1854942`: el teléfono del puesto guarda una lista
**recortada** (`stationCheckinAllowlist`, `server/lib/doorPrivacy.js`): sin
documento ni sus últimos 4, sin número de socio y sin código de puerta, con
ETag propio (`|station1`). Por eso sin señal no se valida código ni DNI.

| Pieza | Qué hace |
|---|---|
| `GET /checkin/station/:slug/allowlist` | La lista recortada del puesto (ver arriba). Solo una cuenta `seguridad_plu_arg` de ese evento con el evento abierto |
| `POST /checkin/station/sync` | Manda un ingreso encolado. Mismas RPC que en vivo; credencial del evento de la cuenta (403 `event_scope`); zona de la cuenta (PLU16); otra jornada a revisión (PLU17); **sin ingreso forzado** (el cuerpo no lo acepta). Rastro con `offline`, `device_id` `station:<id>` y el id local, así un reenvío no duplica |
| `GET /checkin/station/:slug` | Suma `zoneScope`, para aplicar sin señal la misma regla de zona |
| `scanStationOffline` (`securityStation.js`) | Veredicto con `buildOfflineScanResult` (`offlineScanVerdict.js`, el mismo del escáner del panel) y cola persistente **antes** de decir "pasa" |
| `SecurityStationPage` | Baja la lista y drena la cola con cada refresco (al abrir, cada 60 s, al volver la señal o la pestaña). Sin señal, o tras un "sin respuesta" del servidor (modo degradado de 30 s, para no esperar el timeout en cada persona), valida con la lista |

Qué ve el operador: igual que con señal, primero la ficha azul para confirmar;
después **"Pasa · guardado sin señal"**, verde con borde punteado y reloj
(`src/styles/pages/checkin-app.css`), y "Validado con la lista de las HH:MM.
Se confirma cuando vuelva internet". "No está en la lista" y "Sin lista en el
teléfono" son ámbar: derivar, no fraude. Una línea de estado dice cuántos
ingresos faltan enviar y de qué hora es la lista, y la nube de arriba a la
derecha, cuántos esperan.

Borrado: la lista se va al salir (logout → `purgeOfflineCheckinData`), cuando
la sesión vence o pierde el permiso, y cuando el evento cierra. La cola se
queda: se manda la próxima vez que se abra el puesto o el escáner del panel en
ese teléfono. Una lista de más de 36 h se descarta sola.

Lo que **no** hace sin señal: foto del competidor, código XXX-XXX, `TCK-`,
DNI y número de socio, **pase de 1 día** (`first_entry_day`: el día lo traba
el servidor, `needs_online` "Esta credencial se confirma con internet"),
rastro del "No pasa" e ingresos forzados. La entrada en calor **sí** se decide
con la lista desde `20280107100000` (`src/lib/warmupAccess.js`); solo sin
ese dato pide servidor (`needs_online`). Un
ingreso que el servidor sí registró antes del timeout se reconoce al
sincronizar como el mismo (PLU06 de esta cuenta después del escaneo).

Archivos: `server/routes/tickets.js`, `src/services/securityStation.js`,
`src/services/offlineScanVerdict.js`, `src/services/offlineCheckinSync.js`
(transporte parametrizable), `src/pages/SecurityStationPage.jsx`. Tests:
`tests/api.stationOffline.test.js`, `tests/stationOffline.test.js`,
`tests/offlineCheckinSync.test.js` y la story
`Pages/SecurityStationPage → SinRespuestaConLista`.

**Límite fundamental (no se esconde):** dos dispositivos sin comunicación
entre sí no pueden saber en tiempo real si el otro ya admitió una entrada. Se
detecta recién al sincronizar, como conflicto. Lo único que lo evita es que no
puedan recibir la misma entrada (particiones).

---

## 5. Estados y reglas

### 5.1 Estados separados por concepto

No hay una sola máquina con `ISSUED/CHECKED_IN/REFUNDED/...`. Cada concepto
vive en su tabla y la puerta los combina:

| Concepto | Tabla.columna | Estados |
|---|---|---|
| Pago de la orden | `ticket_orders.status` | `creado → pendiente → aprobado`; `rechazado`, `cancelado`, `reembolsado` |
| Estado comercial de la entrada | `tickets.status` | `pendiente_pago → pagada → cancelada` |
| Vigencia de la entrada | `valid_from/valid_until`, `access_override_*`, día trabado del juego | calculada; no es un estado guardado |
| Inscripción del competidor | `event_registrations.status` | `borrador`, `pendiente_pago`, `observada`, `pagada`, `confirmada`, `cancelada` |
| Habilitación deportiva | ventana `event_competitor_door_window` + afiliación al día | calculada |
| Acreditación operativa | `check_ins` | una fila por credencial y jornada (`access_window_key`) |
| Intento de escaneo | `checkin_scan_events` | append; nunca cuenta como ingreso |
| Pendiente offline | cola en IndexedDB del dispositivo | local hasta sincronizar |

### 5.2 Transiciones de la acreditación

| Desde | Hacia | Actor | Condición | Auditoría |
|---|---|---|---|---|
| sin ingreso en la jornada | ingreso | cuenta con `admin.checkin.execute` asignada al evento | entrada `pagada` o inscripción admitida, dentro de ventana y zona | `check_ins` + `checkin_scan_events` + `ticket.checked_in` |
| sin ingreso, fuera de ventana o zona | ingreso forzado | `admin.checkin.override` | motivo de 8+ caracteres | `ticket.checked_in_override` con motivo |
| ingreso | ingreso (otra vez, misma jornada) | — | **prohibido** (índice único) | el intento queda como `already_used` |
| ingreso offline encolado | ingreso confirmado | sincronización | la entrada sigue admisible y es el mismo día | evidencia `offline` |
| ingreso offline encolado | conflicto | sincronización | ya ingresó en otro lado, cancelada u otro día (PLU17) | visible en el escáner y en el Command Center |

Una entrada válida **no habilita a competir**: el competidor entra con su
inscripción (`staff_check_in_registration`), que exige inscripción admitida,
afiliación al día y fechas del torneo. La entrada de espectador no abre la
zona de entrada en calor (`credential_scopes`).

### 5.3 Cambio de esta tanda: la duda del puesto sobrevive a recargar

Antes, si el puesto quedaba en "incierto" y el operador recargaba la página,
el reintento mostraba "ya usada" en rojo a alguien que sí había entrado
(escenario 38 de `PRODUCTION_READINESS.md`). Ahora la huella SHA-256 del
código (no el código, que es una credencial al portador) queda en
`sessionStorage` de esa pestaña durante los 2 minutos de la ventana de replay.
Archivos: `src/services/securityStation.js`, `src/pages/SecurityStationPage.jsx`.
Tests: `tests/securityStationReplay.test.js`.

---

## 6. Concurrencia y carga: resultados medidos

**Condiciones.** Supabase local (Docker Desktop, Windows 11, 32 hilos) con las
343 migraciones del repo. Llamadas a `staff_check_in_ticket` por PostgREST con
la service role, que es el camino que usa Express. 10.000 entradas sembradas
por `scripts/load/seed-door-load.sql`. Script: `scripts/load/door-checkin-load.mjs`
(se niega a correr contra un host que no sea local). Corridas del 06/12/2026.

**No mide** Express, Vercel ni la red del estadio: es el piso del backend, no
lo que ve el operador. **No es la base hosteada**, que es una instancia Nano
mucho más chica: los números absolutos no se trasladan.

### 6.1 Integridad: la misma entrada a la vez

| Pedidos simultáneos | Ingresos | PLU06 (ya usada) | Cortados antes de la base | Filas en `check_ins` |
|---|---|---|---|---|
| 100 | 1 | 99 | 0 | **1** |
| 200 | 1 | 199 | 0 | **1** |
| 500 | 1 | 242 | 257 | **1** |
| 1.000 | 1 | 236 | 763 | **1** |

La integridad se sostiene en todas las escalas. Por encima de unos 240
sockets abiertos a la vez, el proxy de puertos de Docker Desktop corta
conexiones (`UND_ERR_SOCKET`) antes de llegar a la base. En el puesto, ese
corte se ve como "No pudimos confirmar el ingreso. Volvé a escanear antes de dejar pasar.", nunca como ingreso ni
como fraude. Es un límite del entorno local; el del gateway hosteado no se
midió.

### 6.2 Doble envío (timeout + reintento)

500 entradas, cada una mandada dos veces en simultáneo: 500 ingresos, 500 PLU06,
**500 filas**. Ninguna entrada quedó con dos ingresos.

### 6.3 Latencia con entradas distintas

| En vuelo | Entradas | Ingresos/s | p50 | p95 | p99 | Máx. |
|---|---|---|---|---|---|---|
| 50 | 5.000 | 1.285 | 19 ms | 123 ms | 195 ms | 393 ms |
| 50 | 8.000 | 1.579 | 17 ms | 106 ms | 183 ms | 394 ms |
| 150 | 8.000 | 310 | 347 ms | 1.368 ms | 2.029 ms | 3.659 ms |
| 150 | 6.000 | 336 | 318 ms | 1.258 ms | 1.992 ms | 3.855 ms |

Con 150 pedidos en vuelo el cuello de botella es **PostgREST** (CPU al
~2.500 %), no Postgres (36 % de CPU, sin esperas por locks, solo escritura de
WAL). No hay una fila compartida que serialice los ingresos.

**Qué significa para el día del torneo.** Un puesto tiene como mucho un
pedido en vuelo, porque bloquea el escáner mientras espera. Con 20 puestos son
20 pedidos en vuelo, por debajo de la corrida de 50. La demanda real es baja:
10.000 personas en 15 minutos son 11 ingresos/s. El objetivo del pedido
(p95 ≤ 300 ms, p99 ≤ 800 ms en el backend) **se cumple en local a 50 en vuelo y
no a 150**. En la hosteada **no está medido**.

### 6.4 Command Center bajo carga

- Durante la carga, consultado cada segundo: p95 de 130 a 215 ms con 50 en
  vuelo, y 1,3 a 1,7 s con 150 (comparte PostgREST). Cero errores.
- Solo, con 6.000 ingresos y 20.000 escaneos del día: **40 ms** de ejecución
  en Postgres (`EXPLAIN ANALYZE`, tres corridas).
- Es una sola consulta por pedido. El panel la pide cada 30 s con Realtime
  conectado y cada 15 s sin él, y nunca con la pestaña oculta.

### 6.5 El camino del puesto, ajustado

Antes, un escaneo de entrada en el puesto hacía cinco idas a la base, cuatro
en fila: evento → ubicar QR → ingreso (con un `verify` completo en paralelo,
sólo para el nombre) → telemetría. Ahora son cuatro idas y tres en fila:

| Paso | Antes | Ahora |
|---|---|---|
| Evento abierto y ubicar el QR | en fila | **en paralelo**; la búsqueda sólo se adelanta para una cuenta de Seguridad de ese evento |
| Nombre, credencial y tipo para cotejar | `get_ticket_by_qr_token` aparte (la RPC más pesada) | salen de la **misma lectura** que ubica la entrada (`ticketHolderForStation`) |
| Ingreso | `staff_check_in_ticket` | igual |
| Telemetría | `checkin_scan_events` | igual |

Una ida menos por escaneo también descarga a PostgREST, que fue el cuello en
§6.3. El veredicto y las reglas no cambian: el ingreso sigue esperando el
evento validado, y el nombre del titular no va a la telemetría (test).

La respuesta del puesto lleva `Server-Timing` (`event`, `locate`, `checkin`,
`finish`, en ms; sin datos del QR ni de la persona). Con eso se mide la puerta
en producción desde las DevTools del puesto, sin instrumentar nada más.

**No medido:** cuánto baja la latencia en Vercel contra la hosteada. La cuenta
de idas a la base es exacta; los milisegundos hay que leerlos de
`Server-Timing` en el operativo o en staging.

### 6.6 Lo que falta medir

- La base hosteada (Nano: 15 slots del pooler en Session mode). Requiere un
  proyecto de staging. **No correr esto contra producción.**
- Express en Vercel: arranque en frío y `maxDuration`.
- El tiempo de cámara hasta el veredicto en teléfonos reales.
- Pruebas de soak (horas) y de reconexión masiva.

---

## 7. Command Center (nuevo)

Panel en vivo dentro de la sección del evento, arriba del seguimiento de
escaneos. Lo ven las cuentas con `admin.audit.read` (admin) o
`admin.checkin.audit` (coordinación de seguridad, solo de sus eventos).

| Muestra | Fuente | Regla |
|---|---|---|
| Espectadores y competidores **hoy** y acumulados | `check_ins` | personas, no escaneos; un juego de dos QR cuenta como una persona (`bundle_id`) |
| % sobre emitidas y confirmados | `tickets.is_primary_credential` pagadas, inscripciones `pagada`/`confirmada` | el denominador es **todo el evento**: incluye pases de 1 día del otro día y competidores que levantan el otro día. Un 50 % el sábado puede ser "todos los que se esperaban" |
| Ingresos por minuto (30 min) | `check_ins` | filas de ingreso (una por credencial y jornada), minutos vacíos en cero. El último punto es el minuto **en curso** |
| "Ingresos último minuto" y promedio de 10 min | la misma serie | desde el 11/12 salen de minutos **completos** (`src/services/commandCenterRate.js`); el minuto en curso se informa aparte en la bajada. Antes el minuto a medio llenar se mostraba como "último minuto" y bajaba el promedio |
| Por puerta | `check_ins.gate` del día | filas de ingreso, no personas: el ENTRENADOR de un juego que entra al calor suma en su puerta; una planilla suma como `Planilla <listado>` |
| Duplicados, inválidos, no habilitados, "No pasa" | `checkin_scan_events` del día | intentos, nunca personas. Un rechazo al sincronizar `already_used` suma acá **y** en "rechazados al sincronizar" |
| Ingresos sin señal y rechazados al sincronizar | `checkin_scan_events` con `offline` y `evidence = 'server'` | los rechazados son conflictos a revisar; **sin** las filas de planilla. Lo que todavía está en los teléfonos **no** aparece hasta que sincroniza |
| Planillas de papel: filas registradas y a revisar | `checkin_scan_events` con `device_id` `paper:<listado>` | aparte: un error de tipeo al digitalizar no es un conflicto de la puerta |
| Puestos: último escaneo, últimos 15 min, ingresos del día | `checkin_scan_events` agrupados por cuenta (`actor_label`) | **no** afirma "conectado": solo cuándo llegó el último escaneo; una planilla no es un puesto. "N lecturas sin señal" del puesto cuenta **toda** fila `offline` (ingresos, rechazos al sincronizar y, en la mesa del panel, la vista previa más el ingreso): no es un subconjunto de "Ingresos hoy" |
| Frescura | Realtime + sondeo | "En vivo", "Actualizado" o "Desactualizado desde" (más de 45 s sin datos) |

El detalle de cada número (qué cuenta, qué no, cuándo queda viejo) está en
[`PROTOCOLO_PUERTA.md`](./PROTOCOLO_PUERTA.md) §3.

Archivos: migración `20271221100000_event_command_center.sql` (aplicada en la hosteada el 06/12),
redefinida por `20280121100000_command_center_counts_once.sql` (admitido = sólo
`checked_in`; la vista previa `ready` aparte; puestos por cuenta),
ruta `GET /api/tickets/checkin/command-center/:eventSlug`,
`src/components/admin/AdminEventCommandCenter.jsx`. Sin la migración, el panel
dice qué falta y la puerta sigue igual. Tests:
`tests/api.checkinScanEvents.test.js` (alcance por evento, permiso y
migración faltante), `tests/api.eventScopeContract.test.js` y
`tests/integration/eventCommandCenter.integration.test.js` (la RPC real:
personas por juego, papel separado, planillas fuera de puestos).

### 7.1 Digitalizar planilla en papel (nuevo)

Al lado del Command Center. Solo `admin.checkin.audit` (coordinación de
seguridad de su evento y administración); el operador de puerta no
digitaliza.

- **Entrada:** el número de listado del encabezado (`LST-<EVENTO>-<PARTICIÓN>-v<k>`)
  y una línea por fila marcada: `REF HH:MM INICIALES observación`. La Ref. es
  el `ticket_code` (`TCK-00012`) o `INS-` + 8 hex del id de la inscripción.
  Ninguna de las dos abre la puerta: el listado no lleva credenciales al
  portador.
- **Regla:** cada fila pasa por la **misma RPC** de ingreso que el QR. Lo que
  la puerta digital rechazaría, el papel también lo rechaza.
- **Conflicto:** si la persona ya entró con el QR, la fila sale "Conflicto: ya
  ingresó" con hora y puerta, y no se pisa nada. Si ya se había cargado desde
  la misma planilla, lo dice.
- **Otra jornada:** no se registra como ingreso; queda a revisión (misma regla
  que la cola offline, PLU17). Por eso el runbook pide digitalizar el mismo día.
- **Ref. ambigua** (dos inscripciones con el mismo prefijo): a revisión.
- **Listado reemplazado** por una versión nueva o no registrado: se avisa,
  pero se carga igual (la marca en papel ya ocurrió).
- **Hora:** el ingreso queda con la hora anotada en el papel, no con la de la
  carga. Las RPC de ingreso graban `now()`; después,
  `staff_set_paper_check_in_time` la corrige sólo si la fila es de una planilla
  (`gate` "Planilla …"), se creó hace menos de 5 minutos y la hora nueva es
  anterior y de la misma jornada (la ventana de acceso no cambia). Si la
  corrección falla, el ingreso queda igual, con la hora de la carga.
- **Rastro:** `checkin_scan_events` con `offline = true`, puerta
  `Planilla <listado>`, hora de la planilla, iniciales y observación. El id del
  rastro es estable por (planilla, fila): reenviar la misma planilla no
  duplica. En el Command Center va en su propia línea, no en "Ingresos sin
  señal" ni en la lista de puestos.

Archivos: `server/modules/checkin/paperDigitization.js`, ruta
`POST /api/tickets/checkin/paper` (registrada antes de `/checkin/:qrToken`),
`src/components/admin/AdminPaperDigitization.jsx`, `src/lib/paperSheetLines.js`.
Tests: `tests/paperDigitization.test.js`, `tests/accreditationPanels.render.test.jsx`
y la regla de la hora contra la base en
`tests/integration/eventCommandCenter.integration.test.js`.
Los filtros por rango de UUID y por `snapshot->>reference` se probaron contra
PostgREST local.

---

## 8. Modelo de amenazas

P: probabilidad, I: impacto (A alto, M medio, B bajo). "Residual" es lo que
queda con lo implementado.

| Amenaza | Prevención | Detección | Mitigación / recuperación | P/I | Residual |
|---|---|---|---|---|---|
| Captura de pantalla compartida | uso único por jornada | `already_used` con hora y puerta | cotejo de cara (competidor) o nombre en la ficha azul; documento solo si se entró por DNI; "Regenerar QR" | A/M | entra el primero que llega |
| QR impreso varias veces | ídem | ídem | ídem | M/M | ídem |
| QR alterado o inventado | token aleatorio de 122 bits en registro cerrado | `not_found` | — | B/B | nulo |
| Entrada de otro evento | `event_id` en la RPC | `other_event` | — | M/B | nulo |
| Cancelada, reembolsada o revocada | `status = 'pagada'` | PLU05 | — | M/M | offline: entra hasta resincronizar (B-P2-5) |
| Inscripción incompleta o competidor no habilitado | `staff_check_in_registration` | `not_ready`, PLU14/15 | derivar a mesa | M/M | nulo online |
| Suplantación | cotejo del operador; foto del competidor | — | — | M/A | depende del operador |
| Misma entrada en dos puertas a la vez | lock + índice único | PLU06 al segundo | — | M/A | nulo online (§6.1) |
| Doble escaneo accidental | cooldown del escáner; índice único | — | — | A/B | nulo |
| Pedido duplicado o timeout tras el commit | índice único; replay por cuenta | `byCurrentAccount` | "incierto" → reescanear | M/M | nulo |
| Caída de Internet en el predio | — | indicador de conexión | escáner del panel offline o papel | M/A | duplicados entre dispositivos offline (§4) |
| Caída de backend o base | — | `/api/ready` 503, monitor | offline o papel | B/A | ídem |
| Caída de la caché | la caché no decide ingresos | — | — | — | nulo |
| Saturación | limitadores por cuenta; un pedido en vuelo por puesto | 429, latencia | — | B/M | no medido en la hosteada |
| Dispositivo robado | sesión del puesto atada al acceso | — | dar de baja la cuenta (corta al instante online) | B/M | un escáner offline conserva su lista hasta que se purga |
| Hora del dispositivo manipulada | ventanas con hora del servidor; `doorClock` | offset | — | B/M | offline usa el último offset conocido |
| Abuso de permisos | roles por evento, deny-by-default, test de contrato | auditoría | — | B/A | ver §10 |
| Filtración de padrones | lista del puesto recortada (sin documento ni códigos); lista PDF del puesto auditada y con tope; allowlist con huellas | — | purga al cerrar el evento | B/A | el escáner offline lleva tokens en claro (L4, aceptado) |
| Enumeración y fuerza bruta | 90 códigos/min, 31⁶ combinaciones | 429 | — | B/M | nulo |
| Pérdida de registros offline | IndexedDB sobrevive al cierre | contador de pendientes | sincronizar seguido | M/M | un teléfono perdido sin sincronizar se lleva sus ingresos |
| Activación accidental de dos autoridades | no hay segunda autoridad (sin modo B) | — | — | — | nulo |

El detalle de los 40 escenarios de falla con su evidencia está en
`PRODUCTION_READINESS.md` §3.

---

## 9. Pendiente y decisiones

**Decisiones del usuario:**

1. ~~¿El puesto de Seguridad tiene modo offline?~~ Sí, decidido el 06/12 (§4.1).
2. ¿Particiones por puesto en el código (rango asignado y aviso de "puesto
   equivocado")? Hoy es procedimiento.
3. ~~Aplicar `20271221100000` (Command Center) en la hosteada.~~ Aplicada el
   06/12 con OK del usuario, junto con `20271230100000` y `20271231100000`.
4. El preset `seguridad_plu_arg` tiene `admin.checkin.override` y
   `admin.tickets.enable`. El puesto no los usa, pero la cuenta los tiene. El
   pedido pide que un operador no pueda acreditar por excepción. Quitarlos
   toca `src/lib/permissions.js` y la base, y no se hizo sin OK.
5. `deviceId` en `check_ins` para distinguir dos teléfonos con la misma cuenta
   (B-P2-4, diferido). Requiere migración.

**Sin hacer en esta tanda:**

- Medición contra la base hosteada (§6.6).
- Pruebas en teléfonos reales: cámara, linterna, luz solar, batería.

---

## 9b. Búsqueda por DNI en el puesto (10/12/2026)

Revierte, con resguardos, la decisión del 06/12 (b1854942) de que el puesto no
buscara por DNI. La pidió el responsable del proyecto para la puerta del
Pitbull: es la tercera vía, después del QR y del código XXX-XXX. La cuarta es la
planilla en papel con re-carga.

- **Solo el número completo.** 7 u 8 dígitos (`shared/stationDniCode.js`). Sin
  búsqueda parcial ni por nombre. El número de socio sigue sin buscarse.
- **Solo este evento.** `lookupCheckinCredentials(eventId, { dni })` y, de lo que
  encuentra, solo las credenciales que la puerta del puesto puede abrir.
- **Misma ficha que un QR.** Sale por `POST /checkin/station` como
  `DNI:<número>`, con vista previa y confirmación. Al confirmar se revalidan
  pago, día, zona y uso único. El puesto nunca ve una lista de candidatos: si la
  persona tiene varias credenciales, el servidor elige la que abre esta puerta.
- **Tope por cuenta.** 8 búsquedas sin resultado cada 5 min (bloqueo de 2 min) y
  80 búsquedas cada 10 min (bloqueo de 5 min), más el límite por IP del código
  de puerta.
- **Auditoría sin el documento.** `checkin_scan_events.metadata.lookup = { via:
  'dni_typed' | 'dni_barcode', fingerprint }`, donde `fingerprint` es un HMAC
  con `AUTH_SECRET`. El DNI no se guarda ni se loguea.
- **Sin señal, no.** La lista del teléfono no tiene documentos: el puesto lo
  dice (`offline_dni`) y no prueba la lista.
- **Práctica.** 00.000.001 (atleta), 00.000.002 (entrenador) y 00.000.003
  (espectador) se resuelven en el teléfono y no registran nada.

## 10. Roles

| Rol del pedido | Rol del sistema | Notas |
|---|---|---|
| SUPER_ADMIN | `admin_maximal` | todo |
| EVENT_ADMIN | `admin_plu_arg` | todo salvo borrado definitivo |
| EVENT_COORDINATOR | `organizador_evento` (por evento) | sin publicar ni cobros globales |
| SECURITY_SUPERVISOR | `coordinador_seguridad` (por evento) | equipo, zonas, escaneo, forzar ingreso, auditoría de escaneos, Command Center |
| SECURITY_OPERATOR / ACCREDITATION_OPERATOR | `seguridad_plu_arg` | solo el puesto; ver decisión 4 |
| AUDITOR / REPORT_VIEWER | `plu_arg` (lectura) | sin Command Center (no tiene `admin.checkin.audit`) |

Toda autorización se verifica en el backend (`requirePermission`,
`assertEventSlugScope`). `tests/api.eventScopeContract.test.js` recorre todas
las rutas y falla si una queda abierta a una cuenta por evento sin estar en la
lista revisada.

---

## 11. Matriz de trazabilidad (§5-§13 y §19-§28 del pedido)

✅ implementado y probado · 🟡 parcial o solo procedimiento · ❌ no implementado · 📄 decisión documentada

| § | Requisito | Estado | Implementación | Evidencia |
|---|---|---|---|---|
| 5 | QR con autenticidad | 📄 | token aleatorio en registro cerrado; firma para documentos | §3 |
| 5 | Datos mínimos en el QR | ✅ | solo el token | `doorPrivacy`, SECURITY.md |
| 5 | Rotación y revocación | 🟡 | "Regenerar QR" del atleta; cancelación de entrada | `credential/rotate` |
| 6 | Un solo consumo bajo concurrencia | ✅ | lock + índice único | §6.1, `concurrencyGuards.integration` |
| 6 | Reintento sin doble acreditación | ✅ | índice único + replay | §6.2, `securityStationReplay` |
| 6 | Resultado de un timeout | ✅ | "incierto" + replay persistente | §5.3 |
| 7 | Estados separados | ✅ | §5.1 | — |
| 7 | Manual con las mismas reglas | 🟡 | forzar ingreso audita y saltea solo vigencia o zona | `staff_force_check_in_ticket` |
| 8 | Espectador ≠ competidor | ✅ | RPC distintas, zonas | `TICKET_MULTI_QR.md` |
| 9 | Escáner profesional | ✅ | puesto: escaneo continuo, código manual, sonido, pantalla siempre encendida | runbook §2 |
| 9 | Linterna y zoom | 🟡 | linterna sí (`torch` si la cámara lo declara, `AdminQrScanner.jsx`); zoom y selección de cámara no | — |
| 10 | Estados visuales inequívocos | ✅ | texto + ícono + sonido + color | `SecurityStationResult` |
| 10 | Offline ≠ confirmado | ✅ | escáner del panel: "pendiente de confirmar" | runbook §3 |
| 11 | Modo A | ✅ | — | — |
| 11 | Modo B | 📄 | no se construye | §4 |
| 11 | Modo C | ✅ | escáner del panel y puesto de Seguridad | §4.1, `api.stationOffline`, `stationOffline` |
| 11 | Modo D | ✅ | runbook + listado de la otra sesión + digitalización | `paperDigitization.test.js` |
| 12 | Particiones | 🟡 | procedimiento | §4, decisión 2 |
| 13 | Sincronización idempotente | ✅ | `clientId` único por dispositivo | índice `checkin_scan_events_device_client_idx` |
| 13 | Conflictos visibles | ✅ | escáner + Command Center | §7 |
| 13 | Sin decidir por la hora local | ✅ | manda el servidor | `doorClock`, PLU17 |
| 19 | Búsqueda de participantes | ✅ | DNI, número de compra, código | `POST /checkin/lookup` |
| 19 | Búsqueda por DNI en el puesto | ✅ | §9b | `api.stationDniLookup`, `stationDniCode` |
| 20 | Command Center | ✅ | §7 | tests de ruta |
| 20 | Personas ≠ intentos | ✅ | §7 | RPC |
| 21 | Gestión de dispositivos | 🟡 | por cuenta; puestos vistos por último escaneo | §7, decisión 5 |
| 22 | Roles y permisos | ✅ | §10 | contrato de alcance |
| 23 | Auditoría append | ✅ | `checkin_scan_events`, auditoría operativa | — |
| 24 | Rendimiento medido | 🟡 | local sí, hosteada no | §6 |
| 25 | Caída de servicios secundarios no frena la puerta | ✅ | mail con timeout; Realtime opcional; el tablero lee aparte | PRODUCTION_READINESS §3 |
| 26 | Seguridad OWASP | ✅ | auditoría del 05/12 | SECURITY.md §1b |
| 27 | Observabilidad | 🟡 | logs estructurados, `/api/ready`, monitor; sin Sentry | PRODUCTION_READINESS D-P1-4 |
| 28 | Tests de concurrencia contra base real | ✅ | §6, `concurrencyGuards.integration` | — |
| 28 | Load, stress y spike | 🟡 | local | §6 |
| 28 | Soak, chaos, dispositivos reales | ❌ | — | §6.6 |

---

## 12. Verificación de esta tanda (06/12/2026)

| Qué | Resultado |
|---|---|
| `npm run lint` | sin errores; solo advertencias preexistentes |
| `npx vitest run --project default` | 800 archivos: 799 pasan. El único rojo, `membershipFlow.render`, era trabajo en curso de la sesión de certificados; ella lo corrigió y al re-correrlo da 33/33 |
| Tests nuevos o ampliados | `paperDigitization`, `accreditationPanels.render`, `securityStationReplay`, `api.checkinScanEvents`, `api.eventScopeContract`: 38 en verde |
| `npm run build` | ok |
| Migración `20271221100000` | aplica sobre las 342 anteriores en Supabase local; su bloque de verificación pasa |
| Carga y concurrencia | §6, contra Supabase local |
| QA visual | Storybook `Admin/Acreditación`: 390 y 1280 px, claro y oscuro, sin desborde horizontal |
| Puesto más rápido (§6.5), hora del papel, papel separado en el tablero | tests de ruta y de render; integración contra Supabase local: `eventCommandCenter` (nuevo, 3) más `securityEventScope`, `ticketCheckinDuplicate` y `checkinAllowlistRevision` (9) en verde |
| Base hosteada, Vercel, teléfonos reales | **no probado** |
