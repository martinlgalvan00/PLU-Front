# Protocolo operativo de la puerta (Seguridad)

Qué hace el equipo de puerta en cada situación del día del torneo, a quién
escala y qué queda registrado. Cada paso cita el código o la pantalla que lo
respalda (rutas relativas al repo). Lo que no se puede comprobar en el código
(hardware, criterio humano, procesos fuera del sistema) dice **sin verificar**.

Verificado contra `origin/dev` del 11/12/2026 (`09d62745`), antes del Pitbull
Classic (12 y 13/12). Si el código cambia, este documento se revisa.

Complementa: [`EVENT_DAY_RUNBOOK.md`](./EVENT_DAY_RUNBOOK.md) (operación y
plataforma), [`PLAN_B_PUERTA.md`](./PLAN_B_PUERTA.md) (hoja para imprimir) y
[`ACCREDITATION_SECURITY.md`](./ACCREDITATION_SECURITY.md) (arquitectura).

## 1. Base común

### 1.1 Quién es quién (escalamiento)

| Nivel | Quién | Qué decide |
|---|---|---|
| 1 | **Operador del puesto** (cuenta `seguridad_plu_arg`, `/evento/<slug>/seguridad`) | Escanear, cotejar, Confirmar ingreso o No pasa. Nada más: no fuerza, no cobra, no digitaliza |
| 2 | **Mesa de ayuda** (panel o mesa de acreditación) | Todo lo que la pantalla deriva: "derivá a la mesa". Ahí se puede forzar vigencia o zona (nunca un "Ya ingresó": `server/routes/tickets.js`, el forzado solo acepta `validity`/`zone`) y cobrar |
| 3 | **Responsable de puerta / coordinador de Seguridad** (`coordinador_seguridad`, permiso `admin.checkin.audit`) | Partir la fila, pasar a papel, digitalizar planillas (Zonas y seguridad → Papel), mirar el Operativo en vivo |
| 4 | **Organización del evento / fuerza pública** | Persona agresiva, situación que excede la puerta. **Sin verificar**: el sistema no tiene un flujo para esto |

La pantalla del puesto nunca dice "llamá al supervisor": siempre deriva a la
mesa (`src/i18n/locales/es.js` y `admin.es.js`, textos `securityGate.station.*`
y `admin.checkin.scanner.*`). El resto de la cadena es acuerdo humano (**sin
verificar** en código).

### 1.2 Cómo se comporta el puesto en todos los casos

- **Leer no es dejar pasar.** Todo QR, código o DNI abre primero la ficha
  **azul "Cotejá y confirmá el ingreso"** (vista previa,
  `POST /api/tickets/checkin/station` con `mode: 'preview'`; no registra
  ingreso). **Confirmar ingreso** (Enter) hace el ingreso y revalida todo;
  **No pasa** (Esc) lo descarta. La ficha se cierra sola a los 45 s
  (`src/pages/SecurityStationPage.jsx`).
- **Colores** (`src/styles/pages/checkin-app.css`): verde = pasa; verde con
  borde punteado y reloj = pasa, guardado sin señal; ámbar (sin sacudón) =
  revisar / reintentar / otra zona; rojo con sacudón = no pasa; azul = falta
  confirmar. Cada veredicto enciende un marco en toda la pantalla y la lleva
  hasta el resultado (`SecurityStationResult.jsx`).
- El veredicto se borra a los 8 s (barra que se vacía) o con **Escanear otra**.
- Cada pedido corta a los 4 s; tras una falla el puesto trabaja 30 s con la
  lista del teléfono (`src/lib/checkinSyncConfig.js`, `SecurityStationPage.jsx`).

---

## 2. Escenarios

Formato de cada uno: **ve** (lo que dice la pantalla, literal) → **hace** →
**escala a** → **queda registrado** (y en qué métrica de §3 aparece).

### 2.1 QR válido (verde)

- **Ve:** azul "Cotejá y confirmá el ingreso" con foto (competidor), nombre,
  credencial, "Compite … Hoy / Otro día" y la línea de entrada en calor. Tras
  Confirmar: verde **"Ingreso registrado correctamente"** y "Pasa. Ya podés
  escanear al siguiente."
- **Hace:** coteja cara o nombre; Confirmar ingreso; deja pasar.
- **Escala a:** nadie.
- **Queda:** fila en `check_ins` (`access_window_key` `event_day:AAAA-MM-DD`,
  `gate`, `scanned_by_label`), `domain_audit_logs` `ticket.checked_in`,
  `checkin_scan_events` `checked_in` con `evidence='server'`. La vista previa
  que identifica no se registra. → Espectadores/Competidores hoy, ritmo, por
  puerta, "Ingresos hoy" del puesto.

### 2.2 Rechazos, uno por motivo

Textos en `src/i18n/locales/admin.es.js` (`admin.checkin.scanner.outcome` y
sus líneas de acción) y `src/i18n/locales/es.js` (`securityGate.station`).
Motor: `server/modules/checkin/accreditationEngine.js`; SQL:
`supabase/migrations/20280115100000_ticket_bundle_one_entry_per_person.sql`.

| Ve (literal) | Color | Cuándo | Hace | Escala | Rastro (`checkin_scan_events.outcome`) |
|---|---|---|---|---|---|
| "Ya ingresó" + "Ingresó a las HH:MM por <puerta>" | rojo | PLU06: ya entró hoy; o otro QR del mismo juego ya entró por la puerta general ("Esta persona ya ingresó con su credencial …") | No pasa | Mesa, si dice que no entró, con hora y puerta | `already_used` → "Intentos con entrada ya usada" |
| "No habilitado para ingresar" | rojo | PLU05: sin pago, inscripción sin confirmar, afiliación vencida, no habilita hoy | No pasa | Mesa (ahí se cobra) | `not_ready` → "no habilitados" |
| "Este QR todavía no está vigente" + "Es para otro día. No pasa: derivá a la mesa." (línea nueva del 11/12) | rojo | PLU14: día elegido a futuro / torneo no empezó (sale al Confirmar) | No pasa | Mesa | `not_yet_valid` → "no habilitados" |
| "Este QR ya venció" | rojo | PLU15: pase de 1 día trabado en otro día / torneo terminado (sale al Confirmar) | No pasa | Mesa | `expired` → "no habilitados" |
| "Esta credencial no abre esta zona" | ámbar | PLU16: válida para otra puerta | Indicar a qué puerta ir, o pedir el otro QR si tiene dos | — | `wrong_zone` → "no habilitados" |
| "Esta credencial es de otro evento" | rojo | QR de otro evento | No pasa | Mesa | `invalid` → "QR inválidos" |
| "Credencial no encontrada" | rojo | QR o XXX-XXX que no existe, o XXX-XXX de otro evento | Probar código o DNI (con señal) | Mesa | `not_found` → "QR inválidos" |
| "Código inválido" | rojo | No es un QR de PLU | Pedir el QR de su cuenta o de su entrada | Mesa | `invalid` |
| "Credencial no válida" | rojo | QR reemplazado por una reemisión | No pasa | Mesa (que muestre el QR nuevo) | `invalid` |
| "Es un DNI, no una entrada" | rojo | La cámara leyó un documento (la cámara nunca abre entradas por DNI, `src/lib/scanSourceDni.js`) | Pestaña DNI con el documento en la mano | — | — |
| "No se busca por número de socio" | ámbar | Número de socio tipeado | Pedir QR, XXX-XXX o DNI | Mesa | — |
| "No pasa · el ingreso no se registró" | rojo | El operador tocó No pasa | — | Según el motivo | `denied_by_staff` → "No pasa" (solo con señal; sin señal no deja rastro) |

### 2.3 El QR no lee (cámara)

- **Ve:** a los 5 s sin lectura, "¿No lee? Alejalo un palmo, de frente, y que
  suba el brillo de la pantalla." y el botón **Escribir el código**; botones
  Linterna, 2× y cambiar de cámara (`src/components/admin/AdminQrScanner.jsx`).
  Cámara bloqueada: "La cámara está bloqueada" + "Ingresar el código
  manualmente". Tres fallas de cámara: pasa sola al modo código.
- **Hace:** brillo y distancia; 2×; si no, escenario 2.4.
- **Escala a:** mesa, si no hay código ni DNI.
- **Queda:** nada hasta que se lea algo.
- Nota: tras tres fallas el texto dice "Cantá o tipeá el código", pero el
  puesto **no tiene micrófono** (`AdminQrScanner.jsx`): se tipea.

### 2.4 Sin QR → código XXX-XXX → DNI tipeado (solo con señal)

- **Pestaña Código** ("Código de la credencial", ejemplo "AB2-K4M",
  **Verificar**): el XXX-XXX de la entrada o de la credencial del atleta
  (`20280112100000`), o el enlace del QR. Un DNI de 7–8 dígitos tipeado ahí se
  busca como DNI. No acepta número de socio. Un `TCK-` da "Código inválido".
- **Pestaña DNI** ("DNI de la persona", **Buscar**): número completo, 7–8
  dígitos (`shared/stationDniCode.js`). La ficha dice "Encontrado por DNI: pedí
  el documento y fijate que número y nombre coincidan antes de confirmar."
  Con varias credenciales, el servidor elige la que pasa por esa puerta; si
  son de personas distintas: "Ese DNI figura en credenciales de personas
  distintas. No pasa por acá: derivá a la mesa." (`server/routes/tickets.js`).
- **Topes:** 90 pedidos/min por cuenta; 12 códigos fallidos en un minuto traban
  30 s ("Demasiados códigos seguidos. Esperá un momento.",
  `server/lib/doorCodeAttempts.js`); DNI: 8 sin coincidencia en 5 min traban
  2 min y 80 distintos en 10 min traban 5 min ("Búsquedas por DNI en pausa",
  `server/modules/checkin/stationDniLookup.js`).
- **Sin señal:** "Sin señal el código dictado no se valida" / "Sin señal no se
  busca por DNI". → mesa o papel.
- **Escala a:** mesa si no aparece o si el DNI es ambiguo.
- **Queda:** igual que 2.1/2.2. El rastro guarda una huella del DNI, nunca el
  número. **Hueco:** no queda registrado por qué vía entró (§4, P5).

### 2.5 Reingreso / "ya ingresó"

- **Ve:** rojo "Ya ingresó" con hora y puerta, ya en la vista previa.
- **Hace:** no pasa. **No hay registro de egresos**: quien sale y vuelve el
  mismo día no puede reingresar por el sistema (`docs/QR_LIFECYCLE_AUDIT.md`;
  `CheckInExitDialog` es salir de la app, no de la persona). Un "Ya ingresó"
  no se puede forzar en ningún lado.
- **Excepción:** ámbar "Ingreso registrado hace X s" = el propio ingreso que
  quedó en duda (misma cuenta, mismo teléfono, < 2 min,
  `src/services/securityStation.js`): pasa si es la misma persona.
- **Escala a:** mesa, con hora y puerta. Política de reingreso (pulsera,
  sello): **sin verificar**, no existe en el sistema.
- **Queda:** `already_used` → "Intentos con entrada ya usada" (cada intento suma).

### 2.6 Pase de 2 días y pase de 1 día

- La jornada es `event_day:<fecha argentina>`: un ingreso por persona y por
  día; un juego de 2 QR es una persona en la puerta general
  (`20280115100000`, `20280123100000`).
- **Pase de 2 días, día 2:** pasa normal; "Ya ingresó" solo si entró hoy.
- **Pase de 1 día** (`first_entry_day`): lo traba el primer ingreso de
  cualquiera de sus QR. Usado el otro día: ficha azul y, al Confirmar, rojo
  "Este QR ya venció". **Sin señal no pasa nunca**: "Esta credencial se
  confirma con internet. No se puede dejar pasar sin señal." y, desde el
  11/12, debajo: "Sin señal no se puede validar. No pasa: derivá a la mesa o
  usá la planilla en papel." (antes no decía qué hacer)
  (`src/lib/ticketValidityPolicy.js` `ticketRequiresLiveDoor`). Que el pase de
  1 día del Pitbull sea `first_entry_day` sale del snippet
  `supabase/snippets/2026-11-30_pitbull_one_day_pass_any_day.sql`; su estado
  en la base real: **sin verificar** desde el código.
- **Competidor:** entra los dos días; la ficha dice "Compite … Hoy / Otro día".
- **Lista A4:** renglón sin tilde con día y hora impresos = ya entró ese día;
  si el día es otro, puede entrar hoy.
- **Escala a:** mesa (vigencia la puede forzar la mesa, con confirmación del
  responsable de que no entró el otro día).
- **Queda:** `check_ins` con la clave del día; rechazos `expired` /
  `not_yet_valid`.

### 2.7 Sin señal

- **Ve:** nube "Sin conexión" / "Sin conexión · N por sincronizar"; línea "Sin
  señal · validando con la lista de las HH:MM" (o "Sin respuesta del servidor
  · …"). La ficha azul sale de la lista guardada; tras confirmar, **"Pasa ·
  guardado sin señal"** (verde punteado) con "Validado con la lista de las
  HH:MM. Se confirma cuando vuelva internet."
- **Hace:** solo QR. Código, `TCK-`, DNI, socio y pase de 1 día → mesa o papel.
  "No está en la lista" / "Sin lista en el teléfono" → no pasa, mesa (no es
  fraude). No salir del puesto.
- **Escala a:** responsable de puerta (avisar el corte); si pasa de 5 min, él
  decide el escenario 2.9.
- **Queda:** cola en el teléfono (IndexedDB). Al volver la señal sale sola (cada
  25 s, 3 intentos con espera creciente; los agotados se reabren) y queda en
  `check_ins` + `checkin_scan_events` con `offline=true`,
  `device_id='station:<id>'`. → "Ingresos sin señal" y "rechazados al
  sincronizar" **recién al sincronizar**. Lo rechazado aparece en rojo "N para
  revisar" en la nube, con nombre y motivo: esa persona ya está adentro.
- **Límite:** dos puestos sin señal pueden admitir la misma entrada; se ve
  recién al sincronizar (conflicto).

### 2.8 Se cae el teléfono, se queda sin batería o se recarga la página

- **Ve:** al reabrir, el puesto vuelve con su lista (también con la API caída,
  `e2e/station-reload-resilience.spec.js`) y la nube con lo pendiente.
- **Hace:** reabrir **con la misma cuenta** en el mismo teléfono: la cola solo
  la envía su dueña (`src/lib/offlineCheckinOwner.js`). Otra cuenta ve "N
  ingresos de otra cuenta" y no los puede enviar. Si quedó un escaneo "en
  duda", reescanear en menos de 2 min (ámbar "Ingreso registrado hace X s").
- **Escala a:** responsable de puerta si el teléfono no vuelve: anotar qué
  teléfono, qué cuenta y cuántos pendientes decía la nube.
- **Queda:** la cola sobrevive a cerrar la app y a reiniciar (IndexedDB con
  almacenamiento persistente pedido, `src/lib/durableStorage.js`; el navegador
  puede negarlo). **Se pierde** si se pierde el teléfono o se borran sus datos:
  esos ingresos no existen en el servidor ni en ninguna métrica.

### 2.9 Corte largo → papel

- **Decide:** solo el responsable de puerta, si la red no vuelve en 5 min.
- **Hace:** partir la fila por la primera letra del nombre (un rango por
  puesto); un listado activo por rango (Check-in → "Lista completa en PDF", A4,
  `LST-…`); marcar casillero, hora e iniciales. Respaldo en cada teléfono:
  "Respaldo sin sistema" → **Bajar lista (PDF)** (con señal; 6 cada 10 min;
  un renglón por persona, primera mitad del código, últimos 4 del DNI;
  `server/modules/checkin/stationDoorList.js`).
- **Digitalizar el mismo día:** Zonas y seguridad → Papel → "Digitalizar
  planilla en papel" (`TCK-00012 14:05 JP`, todas fechadas hoy) o "Cargar la
  planilla marcada" del Excel con "Día de las marcas". Cada fila pasa por la
  misma regla que el QR; si ya entró con QR: "Conflicto: ya ingresó", sin pisar.
- **Escala a:** coordinador (digitaliza; la cuenta del puesto recibe 403).
- **Queda:** `check_ins` con `gate='Planilla LST-…'` y la hora del papel;
  `checkin_scan_events` con `device_id='paper:<listado>'`. → "Planillas de
  papel hoy" (aparte de sin señal y de puestos).

### 2.10 Persona agresiva / incidente / escalamiento

- **Ve:** el puesto **no tiene botón de incidente**. Existe
  `POST /checkin/incidents` (tabla `checkin_incidents`), pero la cuenta del
  puesto recibe 403 y ninguna pantalla lo llama.
- **Hace:** no discutir en la fila; No pasa; derivar a la mesa; con agresión,
  apartarse y llamar a la organización / fuerza pública (**sin verificar**:
  proceso humano).
- **Escala a:** responsable de puerta → organización.
- **Queda:** solo el "No pasa" (`denied_by_staff`, con señal) y la **hoja de
  incidencias en papel** (columna "Resolución y supervisor" de la lista A4).
  Nada en el sistema registra el incidente en sí.

### 2.11 Cierre del día y sincronización

- **Ve:** nube "N por sincronizar" → "Enviando N…" → **"Todo sincronizado"**.
  Desde una hora antes del cierre: "Quedan N ingresos sin enviar y el puesto
  cierra a las HH:MM. Buscá señal para que queden registrados."
- **Hace:** con señal, tocar la nube → **Enviar ahora** hasta "Todo
  sincronizado"; abrir "N para revisar" si lo hay y pasarlo a la hoja de
  incidencias; recién entonces **Salir**. Con pendientes y sin señal, el
  diálogo de salida no deja salir ("Seguir en la puerta",
  `src/components/admin/CheckInExitDialog.jsx`).
- **Antes de las 00:00:** lo que sincroniza después de medianoche queda a
  revisión (PLU17) y no cuenta como ingreso; el pase de 1 día igual queda
  trabado en el día del escaneo (`assertTicketOfflineSameDay`,
  `server/routes/tickets.js`).
- **Al cierre del evento** (00:00 del día siguiente a la última jornada): "El
  evento terminó y el puesto está cerrado."; la lista se borra. El job
  `security-user-lifecycle` (cada hora) desactiva las cuentas y las borra
  24 h después; el historial queda (`server/jobs/securityUserLifecycleJob.js`).
- **Escala a:** responsable de puerta con el teléfono que no llegó a "Todo
  sincronizado": anotar cuenta, teléfono y cantidad; esos ingresos se cuentan
  aparte.
- **Queda:** lo sincronizado, en §3. **Hueco:** el panel no ve lo que quedó en
  un teléfono (§4, P1).

---

## 3. Métricas: qué cuenta cada número

Para el jefe de Seguridad y quien mira el panel. Regla general: **los números
del panel solo ven lo que llegó al servidor.** Un teléfono sin señal con
ingresos guardados no aparece en ningún número hasta que sincroniza; lo único
que lo muestra es el chip de la nube de ese teléfono.

### 3.1 Operativo en vivo (Command Center)

`src/components/admin/AdminEventCommandCenter.jsx`, datos de
`staff_get_event_command_center` (`supabase/migrations/20280121100000_command_center_counts_once.sql`).
Se relee al llegar un aviso de ingreso (Realtime) y por sondeo cada 30 s (15 s
sin Realtime); `src/hooks/useEventCommandCenter.js`.

| Número en pantalla | Qué cuenta exactamente | Ojo con |
|---|---|---|
| **Espectadores hoy** | Personas con entrada que tienen un ingreso hoy (`check_ins` de entradas, distintas por `coalesce(bundle_id, ticket_id)`) | Un juego Espectador + ENTRENADOR es una persona |
| "de N entradas emitidas · %" | Entradas principales `pagada` del evento (todas las jornadas) | El denominador incluye pases de 1 día del otro día: el % del sábado no llega a 100 aunque hayan entrado todos los del sábado |
| **Competidores hoy** | Inscripciones distintas con ingreso hoy | — |
| "de N confirmados · %" | Inscripciones `pagada` o `confirmada` | Incluye a quien levanta el otro día (el competidor puede entrar los dos días) |
| **Ingresos último minuto** | Filas de `check_ins` del último minuto **completo** | Desde el 11/12; antes mostraba el minuto en curso a medio llenar (casi siempre 0). Fuente: `src/services/commandCenterRate.js` |
| "Promedio de 10 min completos · minuto en curso" | Promedio de los 10 minutos completos anteriores; aparte, lo que va del minuto actual | Cuenta ingresos (una fila por credencial y jornada), no personas |
| **Intentos con entrada ya usada** | Filas `already_used` del rastro de hoy | Intentos, no personas: la misma persona insistiendo suma cada vez. Un rechazo `already_used` al sincronizar una cola suma acá y en "rechazados al sincronizar" |
| "X QR inválidos · Y no habilitados · Z No pasa" | `invalid`/`not_found`; `not_ready`/`wrong_zone`/`not_yet_valid`/`expired`/`no_registration`; "No pasa" de Seguridad | "No habilitados" junta cinco motivos; el desglose por motivo está en el Seguimiento de escaneos |
| **Ingresos sin señal** | Ingresos de una cola sin señal que el servidor registró (`offline` + `evidence = 'server'` + `checked_in`, sin planillas) | Solo lo ya sincronizado |
| "N rechazados al sincronizar" | Lo que una cola subió y el servidor no registró | Es la lista "Para revisar" de los puestos: esas personas **ya están adentro** |
| Acumulado del evento | Personas con algún ingreso en el evento | — |
| Planillas de papel hoy | Filas digitalizadas registradas / para revisar | No cuentan como "sin señal" ni como puesto |
| **Ingresos de hoy por puerta** | Filas de `check_ins` de hoy por `gate` | Ingresos, no personas: el ENTRENADOR que entra al calor suma en su puerta. La planilla aparece como `Planilla <listado>` |
| Puestos: Último escaneo | Hora del último escaneo **que llegó al servidor**, por cuenta | "Activo" ≤ 5 min, "Quieto" ≤ 30 min, después "Sin escaneos desde…" (`src/services/securityTeamLive.js`). Un puesto sin señal se ve quieto aunque esté trabajando |
| Puestos: Últimos 15 min / Ingresos hoy | Filas del rastro de esa cuenta / filas `checked_in` | — |
| Puestos: "N lecturas sin señal" | Toda fila `offline` de esa cuenta hoy: ingresos, rechazos al sincronizar y, en la mesa del panel, vista previa + ingreso | **No** es un subconjunto de "Ingresos hoy" (antes decía "N sin señal" y se leía así) |
| Pastilla "En vivo / Actualizado HH:MM / Desactualizado desde HH:MM" | Hora de la última foto | Pasa a "Desactualizado" con más de 45 s sin datos |

### 3.2 Equipo en vivo

`src/components/admin/AdminEventTeamLive.jsx` + `src/services/securityTeamLive.js`.
Usa la misma foto del Command Center, unida al equipo por el mail de la cuenta.

| Número | Qué cuenta | Ojo con |
|---|---|---|
| Equipo habilitado | Cuentas de puerta activas del evento | — |
| Escaneando ahora | Personas con un escaneo en el servidor en los últimos 5 min | Un puesto sin señal no cuenta |
| Ingresos hoy (y por zona) | Suma de "Ingresos hoy" de los puestos, atribuida a la **zona actual** de cada persona | Si alguien cambió de zona, sus ingresos de antes se ven en la nueva. Sin planillas. Los egresos no se registran |
| **Ingresos sin señal** | El mismo número del Command Center (confirmados al sincronizar), con los rechazados al sincronizar en la bajada | Desde el 11/12. Antes sumaba las lecturas sin señal de cada puesto (rechazos incluidos) bajo la etiqueta "Ingresos registrados sin conexión". Sin la foto del tablero muestra "—" |
| Acceso (primer/último ingreso, sesiones, dispositivos) | Sesiones de la cuenta (`server/services/securityAccessActivity.js`) | "Dispositivos" es una cota inferior: dos teléfonos iguales cuentan como uno |

### 3.3 Seguimiento de escaneos

`src/components/admin/AdminEventScanReportSection.jsx`, datos de
`staff_get_event_scan_error_report`. Por defecto, todo el evento. **No se
actualiza solo**: desde el 11/12 dice "Actualizado HH:MM" junto a "Actualizar
escaneos".

| Número | Qué cuenta | Ojo con |
|---|---|---|
| Escaneos totales | Todas las filas del rastro del rango | Incluye las vistas previas de la mesa del panel (`ready`): un ingreso por la mesa son dos filas |
| **Ingresos registrados** | Filas `checked_in` | Antes decía "Lecturas habilitadas" |
| Rechazados | Filas que no son `checked_in` ni `ready` | Intentos, no personas |
| "% de rechazo" | Rechazados / (ingresos + rechazados) | Desde el 11/12. Antes se dividía por el total con vistas previas y salía más bajo cuando escaneaba la mesa del panel |
| Resultado de los escaneos (por motivo) | Filas por `outcome` | Es el desglose de rechazos por motivo |
| Escaneos por puesto / por hora | Todas las filas, vistas previas incluidas | Miden actividad, no ingresos (ver §4, propuesta P3) |
| QR con rechazos repetidos | Huellas de QR con 2+ intentos y algún rechazo | — |
| "Últimos N intentos" y sus filtros | Los últimos 100 (o 200 con rango) | Los números de los filtros cuentan **esa tabla**, no el evento (el título dice cuántos son desde el 11/12) |

### 3.4 En el teléfono del puesto

| Lo que se ve | Qué cuenta | Fuente |
|---|---|---|
| Nube "N por sincronizar" / "Sin conexión · N por sincronizar" | Ingresos guardados en **este** teléfono por **esta** cuenta que todavía no subieron (incluye los que agotaron reintentos) | `src/components/admin/DoorPendingSync.jsx`, `src/pages/SecurityStationPage.jsx` (`readOffline`) |
| "N ingresos de otra cuenta" | Cola de otra cuenta en el mismo teléfono: sale cuando esa cuenta vuelve a entrar | `countHeldCheckins` en `src/lib/offlineCheckinDb.js` |
| "Para revisar (N)" (rojo hasta abrirlo) | Ingresos sin señal que el servidor rechazó al volver la red, de las últimas 24 h | `src/services/doorReview.js` |
| "Enviados recién" | Los que salieron de la cola **y entraron**: desde el 11/12 no aparece con tilde quien volvió rechazado (va a "Para revisar") | `DoorPendingSync.jsx` |
| "Validado con la lista de las HH:MM" | Hora de la lista con la que se decidió sin señal | `SecurityStationPage.jsx` (`localNote`) |

En la mesa del panel (`CheckInAppPage`): "Últimos escaneos" guarda **los
últimos 15** de la sesión (`SCAN_HISTORY_LIMIT`), no el total del día; el
Excel de la lista trae la hora de ingreso en hora argentina (antes salía el
ISO en UTC, tres horas corrido).

---

## 4. Huecos y propuestas (no hechas: requieren SQL o un endpoint nuevo)

| # | Hueco | Propuesta | Por qué no se hizo hoy |
|---|---|---|---|
| P1 | **Pendientes sin señal por puesto**: el panel no sabe cuántos ingresos guarda cada teléfono hasta que sincroniza | Latido del puesto (`POST /checkin/station/heartbeat` con `pending`, `exhausted`, `listAt`), guardado en una tabla liviana y mostrado en "Puestos" | Endpoint + tabla + migración nueva |
| P2 | **Esperados hoy**: el % usa todo el evento como denominador | Contar en `staff_get_event_command_center` las entradas válidas hoy (pase de 2 días + pase de 1 día con el día de hoy elegido o trabado) y competidores habilitados hoy | Cambia la función SQL del tablero |
| P3 | Escaneos por puesto/hora incluyen la vista previa `ready` | `where outcome <> 'ready'` en `byGate`/`byHour` de `staff_get_event_scan_error_report`, y agregar "ingresos por hora" (`check_ins`) | Cambia la función SQL |
| P4 | "N lecturas sin señal" del puesto mezcla ingresos y rechazos | `offlineToday` = `offline and evidence='server' and outcome='checked_in'` y un `offlineRejectedToday` aparte, por puesto | Cambia la función SQL (hoy se corrigió la etiqueta, no el número) |
| P5 | No se sabe por qué vía entró cada persona (QR, código XXX-XXX, DNI tipeado, clave de atleta) | Columna `method` en `checkin_scan_events` | Migración |
| P6 | Rechazos por motivo y por hora del **día** en el Command Center | Ya existe por rango en el Seguimiento; sumar el desglose del día al tablero | Cambia la función SQL |
| P7 | Personas distintas rechazadas (no intentos) | `count(distinct qr_fingerprint)` por motivo | Cambia la función SQL |
