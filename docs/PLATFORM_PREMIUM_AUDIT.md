# Auditoría de plataforma y plan — Fase 01 (Premium Sports Management)

- **Fecha:** 07/12/2026
- **Base auditada:** `origin/dev` @ `b9607271` (rama `docs/auditoria-plataforma-premium`)
- **Alcance:** relevamiento de solo lectura del front, el server, las migraciones y los docs. No se tocó código ni la base.
- **Contexto operativo:** el Pitbull Classic es el **12 y 13/12**. El usuario decidió **congelar el operativo**: el escáner, la puerta, la acreditación y los cobros no reciben cambios visuales de riesgo hasta después del evento.

> Método: cuatro relevamientos en paralelo, uno por área, con verificación puntual de los
> hallazgos críticos. Los marcados con **[verificado]** se comprobaron directamente en el código
> durante esta auditoría. El resto sale del relevamiento y tiene rutas citadas para comprobarlo.
> Los conteos de CSS son aproximados porque salen de grep. Nada de lo dicho sobre la base
> hosteada (migraciones aplicadas, flags) se verificó contra producción: sale de los docs.

---

## 1. Resumen ejecutivo

La plataforma está mucho más avanzada de lo que asume el pedido. Ya tiene:
- shell de admin con grupos, sidebar de tres modos y filtrado por permisos;
- tabla compartida (`AdminDataTable`) y familia de filtros;
- workspace de evento con rail;
- Command Center de acreditación en vivo;
- puesto de Seguridad offline;
- planillas de contingencia con casillas y documentos oficiales firmados (Ed25519) con `/verificar`;
- tours del admin con spotlight y tutorial de puerta con videos reales.

Las brechas no están en "construir de cero". Están en cuatro frentes:

1. **Integridad (urgente, independiente del rediseño):** una ruta de check-in que el cliente
   llama y no existe; un probable faltante de ingresos manuales en el Libro de caja; suma de ARS
   con USD en conteos; métricas del Command Center que inflan "admitidos".
2. **Datos a escala:** Personas trabaja sobre una ventana fija de 400 filas sin avisarlo, así que
   filtros, conteos y "seleccionar todo" mienten pasado ese volumen.
3. **Coherencia del sistema:** el design system tiene tokens pero poca adopción (unas 3.560
   ocurrencias de color crudo) y cuatro fuentes de verdad de color. Los filtros tienen cuatro
   layouts superpuestos.
4. **Experiencias que no existen:** Academia, onboarding por rol y versión, simulador de
   entrenamiento aislado, Device Readiness, galería de eventos, readiness operativo del evento,
   drawer de atleta y de cobro, reemisión y revocación por credencial.

---

## 2. Hallazgos críticos (antes del 12/12)

| # | Hallazgo | Evidencia | Impacto | Acción propuesta |
|---|---|---|---|---|
| C1 | **`POST /api/tickets/checkin/by-ticket/:ticketId` no existe en el server** [verificado] | Lo llaman `src/services/ticketApi.js:578`, `useCheckInWorkspace.js:166` y `offlineCheckinSync.js:184`. No hay ninguna ruta `by-ticket` en `server/`. | Cuando la migración `20280101` agregue `ticketId` a la lista, los ingresos **sin red** del panel hechos por búsqueda se encolan por `ticketId`, reciben 404 al sincronizar y se cierran como `not_found`. La persona pasó, pero el ingreso no queda en el servidor. | **No aplicar `20280101` antes del evento.** Después: implementar la ruta sobre la misma RPC de consumo o bloquear esas filas. |
| C2 | **Tutorial offline de la puerta enseña un flujo que no funciona** — runbook corregido (§1.7, §2, §3); el video queda por regrabar | `scripts/record-door-tutorial.mjs` graba con una lista simulada que trae `qrToken` y `gateCode` en claro. La lista real los quita (`server/lib/doorPrivacy.js`). | Los operadores van a intentar validar el código de 6 caracteres sin señal, y no anda. | Corregir el runbook y la capacitación **antes del evento**: sin señal, QR o papel. Regrabar el capítulo después. |
| C3 | **Faltante de ingresos de atletas aprobados a mano en el Libro de caja** — **CONFIRMADO con datos y CORREGIDO** (ver §2.1) | `approve_athlete_payment_order` (última versión en `20261031100000`) no escribe en `athlete_payments`. `ledgerReport.js:240-260` y `eventClosing.js` leen ingresos de atletas **solo** de `athlete_payments`. Para entradas hay una vía alternativa por auditoría (`ticket_order.approved`); para atletas, no. | Transferencias, efectivo y Wise de atletas podrían no figurar en el libro ni en el cierre por evento. | **Confirmar con datos reales** (orden manual aprobada contra el libro del mismo día) antes de cualquier cambio. Es lectura: no hace falta tocar nada para confirmarlo. |
| C4 | **El Command Center sobrecuenta "admitidos" por puesto** | Migración `20271221100000`: `admitted` y `admittedToday` suman `ready` (telemetría) junto con `checked_in`. `rejectedOffline` mezcla rechazos del operador con conflictos de sincronización. | Decisiones operativas sobre números inflados. | Durante el evento, usar los **KPI de personas** (salen de `check_ins`). Corregir la RPC después. |
| C5 | **Las entradas "de prueba" son reales** | `POST /guests/:slug/test` (`server/routes/tickets.js:2016`) | Ocupan cupo, su ingreso es real y aparecen en los conteos. | No usarlas para practicar en producción. El simulador aislado (Fase 08) es la solución. |
| C6 | **Sin `navigator.storage.persist()`** | No aparece en `src/` | Con poco espacio, el navegador puede borrar IndexedDB y con ella la cola de ingresos pendientes. | Cambio chico y de bajo riesgo, pero toca la puerta: **queda para después del evento** salvo OK explícito. Mientras tanto, procedimiento: sincronizar seguido y no cerrar sesión con pendientes. |

### 2.1 C3: confirmación y corrección (07/12)

Consulta de solo lectura sobre la base hosteada:
- 143 órdenes de Mercado Pago aprobadas: todas con asiento.
- **140 órdenes manuales aprobadas sin asiento:** 139 en ARS por $12.715.000 y 1 en USD por 70.
- 0 ingresos cargados a mano que las compensen.

Corrección en `server/modules/finance/ledgerReport.js`:
- `isManualAthleteIncome` y `loadManualAthleteApprovals`, que fechan el cobro con la constancia `payment.approved_manually`. Es el mismo criterio que ya se usaba para las entradas (`isManualTicketIncome`).
- Las dos cargas comparten `loadManualApprovals`.

Corrección en `eventClosing.js`: suma esas órdenes sin duplicar las que ya tienen asiento.

Verificación:
- Tests nuevos en `tests/financeLedgerReport.test.js`.
- `loadLedgerRows` corrido contra la base real devuelve exactamente las 140 filas ($12.715.000 + USD 70).
- No hay migración ni escritura: solo cambia la lectura del reporte.

**Procedimientos para el evento** (no requieren código):
- No reemitir credenciales con las puertas abiertas: la carrera reemisión–ingreso se cierra recién con `20280105`, que está sin aplicar.
- Una cuenta de puerta por teléfono: las heurísticas de 15 s y 2 min pueden dar un falso "ingresó".
- Dos puestos sin red pueden admitir la misma entrada; el duplicado se detecta recién al sincronizar.
- No encender `ACCREDITATION_ENGINE` ni la firma PT1: el veredicto de la fase 04 es NO-GO.

---

## 3. Garantías criptográficas y transaccionales

| Garantía | Estado | Dónde | Bloqueo para encender | Prioridad |
|---|---|---|---|---|
| Uso único en la base (índices + lock) | **Vigente** | `check_ins_*_access_window_key`, `staff_check_in_ticket`/`_registration` | — | — |
| Manual y QR por el mismo camino de consumo | **Vigente online**, con hueco offline | `/checkin/lookup` → `/checkin/:qrToken`; papel por la misma RPC | Ruta `by-ticket` (C1) | P0 |
| Idempotencia por id de operación | Escrita, **apagada** | `20280103`, `accreditationEngine.js` | `ACCREDITATION_ENGINE=on` + migración. Hoy el servidor ignora la clave. | P1 |
| Recuperar resultado ante timeout con el mismo id | **Parcial** | `GET /checkin/operations/:key` existe, pero **ningún cliente lo usa**. El puesto que cae a la lista encola con un `localId` nuevo, lo que genera un conflicto falso `PLU06`. | Motor + cliente | P1 |
| Firma Ed25519 del QR (PT1) | Escrita, **apagada** | `shared/ticketCredential*.js`, `ticketSigningKeys.js` | `PLU_TICKET_SIGNING_KEYS` (no figura en `.env.example` ni en `GO_LIVE_CHECKLIST.md`) + `20280101` | P1 |
| Verificación offline con claves públicas | **Parcial** | Solo el puesto de Seguridad. El escáner del panel rechaza PT1 sin red. Sin `canIssue`, el manifiesto no se firma. | PT1 | P2 |
| Revocación / reemisión de credencial | Escrita, **sin UI** | `staff_reissue_ticket_credential`, `POST /api/ticket-credentials/tickets/:id/reissue` | `20280101` + `20280105` | P2 |
| Aprobación de pago transaccional e idempotente | **Vigente** | `approve_athlete_payment_order` (`FOR UPDATE`, `duplicate:true`) | — | — |
| Auditoría fiel de aprobaciones concurrentes | **Falla** | `server/routes/athletes.js:4159-4212` graba `paymentTrail` "applied" también para el duplicado. `useAppData.js:3514` ignora `duplicate`. | — | P1 |
| Checklist de aprobación exigido por el server | **No** | `approvePaymentSchema`: el checklist es opcional. El Dashboard aprueba en un clic (`DashboardSection.jsx:882`). | Decisión de producto | P1 |
| Persistencia durable de la cola offline | **Falta** | Sin `storage.persist()` | — | P1 |
| Documentos oficiales firmados | **Vigente** (`20271230`) | `documentSigning.js`, `/verify/:code` | Falta `PLU_SIGNING_KEYS` antes del deploy (según memoria del proyecto) | — |

**Docs desactualizados** respecto del código:
- `ACCREDITATION_SECURITY.md` §2, §3, §8 y §11: dicen que el puesto no tiene offline y que no hay linterna; ya existen las dos cosas.
- `ACCREDITATION_ENGINE.md` §13.
- `TICKET_CREDENTIALS.md` §12.5.
- `PRODUCTION_READINESS.md`, escenarios 15 y 38.

Hay que corregirlos para que no induzcan decisiones equivocadas.

---

## 4. Matriz de trazabilidad

Estado: **Sí** = cumple · **Parcial** = existe con brechas · **No** = no existe.
La columna **Fase** remite al plan (§5). Las rutas cortas son relativas a `src/` salvo que digan `server/` o `supabase/`.

### 4.1 Design system (§5 del pedido)

| Requisito | Estado | Archivos | Brecha |
|---|---|---|---|
| Superficies, acento, texto | Sí | `styles/tokens/palette.css`, `themes/dark.css`, `themes/light.css` | Cuatro familias en paralelo (`--color-*`, `--institution-*`, `--admin-*` y el override monocromo `[data-surface=admin]`). |
| Divider, info, disabled globales | Parcial | `--admin-hairline`, `--admin-status-info`, `--admin-disabled` | Existen solo en el admin. |
| Focus ring | Parcial | `--color-focus-ring` (alpha 0.18) | Contraste dudoso; hay tres variantes. |
| Escala tipográfica de UI | Parcial | `variables.css` (solo display) | Unos 4.636 `font-size` crudos contra 86 con `var()`. |
| Spacing / radius / shadow | Sí / adopción baja | `variables.css` | Unos 1.134 `border-radius` crudos y unos 228 `box-shadow` crudos. |
| z-index | Parcial | 5 tokens | Unos 372 valores crudos; faltan toast, tooltip, popover y tour. |
| Motion | Sí, duplicado | `--duration-*` y `--motion-*`, `motion/tokens.ts` | Dos escalas y easings repetidos. |
| Opacity / breakpoints | No | — | 97 valores distintos de media query; `AdminShell.jsx` hardcodea 767 y 1280 en JS. |
| tabular-nums | Sí | unas 470 líneas | — |
| Tokens de AntD | Desincronizados | `theme/tokens.js` | Azules viejos y el oro como CTA, al revés que `palette.css`. |
| Alias `--color-brand-gold` | Deuda | 886 usos | Ya no es dorado; el nombre engaña. |

**Fase:** 02. Estrategia: no reescribir. Agregar los tokens que faltan (opacity, breakpoints, z-index completo, escala de texto UI, divider/info/disabled globales), sincronizar `theme/tokens.js` y migrar por superficie, empezando por el admin (`admin.css` con unas 345 ocurrencias crudas).

### 4.2 Navegación (§6)

| Requisito | Estado | Archivos | Brecha |
|---|---|---|---|
| Sidebar colapsable y persistente | Sí | `components/layout/AdminShell.jsx` | Persiste solo en localStorage, no por cuenta. |
| Agrupación por dominio | Sí | `ADMIN_NAV_GROUPS` en `lib/content/es.js` | Hoy: Gestión, Eventos, Finanzas, Sistema y PLU USA. Reagrupar sin mover rutas. |
| Breadcrumbs | Parcial | `AdminShell.jsx` | No son links y no muestran el evento ni el atleta. |
| Selector de evento activo | **No** | — | El check-in elige el evento de forma implícita (`AdminPage.jsx:271`). Es riesgo operativo. |
| Command palette | Parcial | `AdminGlobalSearch.jsx` | Busca pero no ejecuta acciones, no tiene recientes y se oculta en mobile. |
| Recientes / favoritos | Parcial | `lib/adminPreferences.js` (fijados) | No hay historial. |
| Visibilidad por permisos | Sí | `lib/permissions.js:580,716`, `lib/roles.js` | — |

Roles reales: `admin_maximal`, `admin_plu_arg`, `plu_arg`, `seguridad_plu_arg` (va directo a la app de puerta), `organizador_evento` y `coordinador_seguridad` (por evento) y `viewer_plu_usa`.
**Fase:** 07 (selector de evento) y 11 (palette).

### 4.3 Onboarding, tours, Academia, videos y simulador (§7–§12)

| Requisito | Estado | Archivos | Brecha |
|---|---|---|---|
| Tours con spotlight, reanudables y con reduced motion | Sí | `components/admin/AdminTourOverlay.jsx`, `providers/AdminTourProvider.jsx`, `lib/adminTourSteps.js` | — |
| Anclas estables | Parcial | `adminTourSteps.js` | 11 de 12 tours usan clases BEM; solo el intro usa `data-tour`. |
| Fallback si falta el elemento | Sí | `AdminTourOverlay.jsx:88-139` | Saltea el paso sin telemetría. |
| Persistencia por cuenta | Sí | `server/routes/uiFlags.js`, `account_ui_flags` | — |
| Persistencia por rol y versión | **No** | — | Una sola marca `admin_tour` para todo el panel. |
| Tours por rol (organizador, coordinador, workspace de evento) | **No** | — | — |
| Welcome / checklist / progreso | **No** | — | — |
| Academia | **No** | — | `ResourcesPage` es pública y para atletas. |
| Videos reales con script reproducible | Parcial | `scripts/record-door-tutorial.mjs` → `public/tutorials/puerta/*.webm` | Solo puerta. Graba el panel y no el puesto. Sin VTT ni transcripción. El capítulo offline está mal (C2). |
| Simulador / modo entrenamiento aislado | **No** | — | La entrada de prueba es real (C5). |

**Fase:** 08 (onboarding, Academia, simulador) y 09 (videos).

### 4.4 Tablas y filtros (§14–§15)

| Requisito | Estado | Archivos | Brecha |
|---|---|---|---|
| Tabla compartida | Sí | `components/admin/AdminDataTable.jsx` (18 usos) | Unas 10 `<table>` propias en el admin. |
| Paginación, orden y filtros en el server | **No** | El backend `GET /api/athletes/admin` ya acepta limit, offset y filtros; el front no los usa. | Ventana de 400 sin aviso; `totals` nunca se lee. |
| Página vs. todos los filtrados | **No** | — | Cada pantalla lo resuelve distinto. **Bug:** `visibleRows` ignora el orden de antd (`AdminDataTable.jsx:480`). |
| Columnas configurables | **No** | — | — |
| Sticky / fixed | Parcial | Las props existen | Casi no se usan. |
| Densidad | Sí | `adminPreferences.js` | — |
| Skeleton | Parcial | `ui/TableSkeleton.jsx` | `AdminDataTable` usa spinner; en cards muestra el mensaje de vacío mientras carga. |
| Teclado en filas | Parcial | — | Solo en cards. |
| Filtros unificados | Parcial | `AdminFilterBar` (4 layouts; `panel` es código muerto) más componentes sueltos en 5 pantallas | Duplicación de popover y toggle. |
| Cancelación y orden de respuestas | **No** | `lib/api.js` | Cobros y Finanzas pueden mostrar resultados de un filtro viejo. |
| Sync con URL | **No** | — | — |
| Bottom sheet en mobile | **No** | `admin-toolbar.css:578` | — |
| Presets de fecha en zona horaria | **Bug** | `lib/adminDateRangeFilter.js` | Compara fecha local con ISO en UTC: lo creado después de las 21:00 ART cae en el día siguiente. |
| Vistas guardadas | Parcial | `AdminSavedViews.jsx` | Solo localStorage y solo 3 secciones. |

**Fase:** 04.

### 4.5 Atletas, Inscripciones y Cobros (§13, §16, §20–§21)

| Requisito | Estado | Archivos | Brecha |
|---|---|---|---|
| Métricas como filtros | Parcial | `AthletesSection.jsx:531` | Los conteos salen de la ventana de 400. |
| Drawer de perfil sin salir de la tabla | **No** | `AdminPage.jsx:383` | La ficha reemplaza la lista y se pierden filtros, página y selección. |
| Completitud con definición real | Sí | `shared/athleteProfile.js` (`REQUIRED_FOR_REGISTRATION`) | Hay dos reglas distintas y ninguna coincide con `BUSINESS_RULES.md`. |
| Estados independientes de la inscripción | Parcial | `constants.js:164` | Un solo filtro mezcla inscripción, pago y habilitación. Pesaje y check-in no son hitos. Habilitación se calcula sobre dos ventanas distintas. |
| Monto con moneda | **Bug** | `RegistrationsSection.jsx:686`, `DashboardSection.jsx:1070`, `paymentOrderCounts` | USD formateado como ARS y sumado con ARS. El orden por monto compara texto. |
| Vistas rápidas de cobros con conteos reales | Parcial | `server/routes/athletes.js:3986` | Conteos sin filtros activos y sin recalcular después de aprobar. |
| Búsquedas de cobros | Duplicadas | 5 buscadores distintos | Consolidar en una. |
| Drawer de revisión | Parcial | `PaymentValidationDialog.jsx` (modal) | — |
| Aprobación sin optimistic UI | Sí | `AthletePaymentOrdersSection.jsx:488` | — |
| Libro de caja con ingresos manuales | **Probable falla** | ver C3 | — |

**Fase:** 05 y 06 (**después del evento**: cobros está congelado).

### 4.6 Eventos, Command Center y Readiness (§17–§19)

| Requisito | Estado | Archivos | Brecha |
|---|---|---|---|
| Galería / lista compacta | Solo lista | `pages/admin/EventsSection.jsx` | — |
| Estados del dominio | Sí | `events.status`, `published`, `shared/registrationSaleState.js` | No existen "en curso" ni "archivado". `visibility_status` y `lifecycle_status` existen en la base pero no se usan. |
| Destacado y orden público | Destacado sí; orden fijo | `lib/eventNavigation.js:227` | — |
| Workspace con rail | Sí | `AdminEventWorkspace.jsx` | El Command Center y el pesaje no tienen pestaña propia. No hay pestaña de Reportes. |
| Cuenta regresiva en el admin | **No** | — | — |
| Confirmación al abrir o cerrar inscripciones y al ocultar | **No** / Parcial | `AdminEventQuickActions.jsx`, `AdminEventSaleControl.jsx` | Se aplican directo con un toast y "Deshacer". Abrir también publica. |
| Readiness | Parcial | `lib/eventPublishReadiness.js`, `EventPublishChecklist.jsx` | Solo contenido y cobro, escondido en la pestaña Página. El operativo (zonas, cuentas de puerta, lista offline, claves) vive solo en markdown. |

**Fase:** 07.

### 4.7 QR, escáner, seguridad y dispositivos (§22–§28)

| Requisito | Estado | Archivos | Brecha |
|---|---|---|---|
| Búsqueda de entradas | Sí | `AdminEventTicketsSoldSection.jsx`, `TicketOrdersSection.jsx` | — |
| Reemisión / revocación por credencial | **No** en la UI | ver §3 | La revocación es por orden; no existe el estado "revocada". |
| Traza de auditoría desde la entrada | Parcial | `AuditSection.jsx` | Sin enlace desde la entrada. |
| QR no utilizable en tablas | Sí | `AdminTicketQrPanel.jsx` | — |
| Calidad del QR | Parcial | `lib/credentialQr.js` | Logo al 20% con H y quiet zone de 4 módulos, pero el mail usa `margin: 2` (`ticketConfirmationMail.js:77`, `eventCredentialNotificationService.js:45`). |
| Escáner (decodificación, cooldown, linterna, sonido, háptica, wakeLock) | Sí | `AdminQrScanner.jsx`, `lib/checkinFeedback.js` | Sin selección de cámara ni zoom. Con varios QR en cuadro toma `codes[0]`. |
| Sin three.js en la puerta | Sí | `App.jsx:843-975` | — |
| Offline (lista, sync, SW, veredicto) | Sí | `services/securityStation.js`, `offlineCheckinSync.js`, `offlineScanVerdict.js` | No hay modo LAN ni particiones. |
| Command Center en vivo con reconexión | Sí | `AdminEventCommandCenter.jsx`, `hooks/useBroadcastTopic.js` | Sobreconteo (C4). |
| Device Readiness | **No** | — | Faltan `enumerateDevices`, `storage.estimate` y `persist`. |
| Historial en el puesto | **No** | — | El puesto borra el último resultado a los 8 s. |

**Fase:** 03 (hardening, **después del evento**) y 10 (variantes visuales de la entrada).

### 4.8 Entradas, certificados y exportaciones (§29–§31)

| Requisito | Estado | Archivos | Brecha |
|---|---|---|---|
| Ticket troquelado | Sí | `ui/TicketPassPreview.jsx`, `BuyerTicketsWallet.jsx` | — |
| Variantes por tipo | Parcial | `ticket_type_credentials` | Solo cambia el texto. |
| PDF de la entrada | **No** | `services/eventCardService.js` | Es un PNG sacado con html2canvas. |
| Wallet | **No** | — | No integrar sin una cuenta de emisor real. |
| Certificados de inscripción, acreditación, participación y afiliación | Sí | `server/modules/documents/officialDocuments.js` | — |
| Certificados de compra, habilitación y resultados | **No** | — | — |
| Exports PDF/XLSX/CSV con foto consistente | Sí | `server/routes/exports.js`, `services/participantsExport.js` | CSV y XLSX sin fecha de corte. Ningún export lista los filtros ni tiene ID de documento (salvo contingencia). |
| Planilla de contingencia con casillas | Sí | `services/securityPdfExport.js` | — |

**Fase:** 10.

### 4.9 Motion, three.js, performance y accesibilidad (§32–§35)

| Requisito | Estado | Archivos | Brecha |
|---|---|---|---|
| three.js lazy y fuera del admin y la puerta | Sí | `chalkField/`, `credential3d/`, `manualChunks` | — |
| Reduced motion | Sí | `motion/useReducedMotion.ts` | Unas 44 animaciones `infinite`, sin auditar. |
| Fuentes | Parcial | `index.html` (Google Fonts) | `MercadoPagoEmbeddedCheckout.jsx` vuelve a cargar Poppins. |
| Métricas LCP/INP/CLS y p95 de acreditación | **Sin medir** | — | Faltan líneas base antes de prometer objetivos. |

**Fase:** 11.

---

## 5. Plan por fases

Orden ajustado al evento del 12–13/12 y al congelamiento.

| Fase | Contenido | Cuándo | Riesgo para el evento |
|---|---|---|---|
| **00. Pre-evento** (sin código operativo) | Confirmar C3 con datos; corregir runbook y capacitación por C2; procedimientos C4, C5 y C6 (§2); corregir docs desactualizados (§3). | **Ya** | Nulo |
| **02. Design system** | Tokens faltantes, sincronizar AntD, escala de texto y z-index; migración por superficie empezando por el admin no operativo. | Antes del evento solo tokens nuevos aditivos; migrar CSS después. | Bajo si es aditivo |
| **08a. Aprendizaje (no operativo)** | Tours con `data-tour` estables, persistencia por tour, rol y versión (extendiendo `account_ui_flags`, migración aditiva), welcome por rol, Academia como sección nueva con lazy. | Puede empezar ya, detrás de flag | Bajo: no toca la puerta |
| **03. QR & Security hardening** | Ruta `by-ticket` (C1); `storage.persist`; corregir la RPC del Command Center; recuperación por `GET /checkin/operations/:key`; auditoría de aprobación duplicada; UI de reemisión; quiet zone del mail. Encender motor y PT1 solo con OK y simulacro. | **Después del 13/12** | Congelado |
| **04. Data experience** | Paginación, orden y filtros en el server (el backend ya los soporta); aviso de ventana; página vs. todos; arreglar `visibleRows`; cancelación y orden de respuestas; sync con URL; unificar `AdminFilterBar`; bottom sheet; arreglar zona horaria de los presets. | Después del evento | Toca cobros |
| **05. Atletas e Inscripciones** | Drawer de atleta que conserva el estado; hitos por dimensión; monto con moneda. | Después de 04 | — |
| **06. Financial** | Drawer de revisión; buscador único; conteos con filtros; libro con ingresos manuales (según C3); separar monedas; decidir si el server exige el checklist. | Después de 04 | Congelado |
| **07. Event Studio** | Galería y lista; selector de evento activo; confirmaciones en abrir, cerrar y ocultar; Readiness operativo con bloqueantes separados del progreso; pestañas Command Center, Pesaje y Reportes; cuenta regresiva. | Después del evento (toca acciones de venta) | Medio |
| **08b. Simulador** | Training Mode con emisor de test separado, datos sintéticos, aislado de producción, banda permanente "MODO ENTRENAMIENTO". | Después de 03 | — |
| **09. Videos** | Generalizar `record-door-tutorial.mjs`: puesto de Seguridad, VTT, transcripción, versión y fecha; regrabar el offline. | Después de 08 | — |
| **10. Documentos** | Variantes visuales por tipo, PDF de la entrada, certificados faltantes, metadatos y ID en los exports. | Después del evento | — |
| **11. Performance y a11y** | Líneas base medidas (LCP/INP/CLS, p95 de acreditación), palette con acciones, teclado en filas. | Continuo | — |
| **12. Production readiness** | Simulacro completo, suite de integración, revisión de seguridad. | Antes de encender motor y PT1 | — |

**Primera entrega sugerida dentro del congelamiento:** Fase 00 más la base de la 08a (anclas
`data-tour` estables y persistencia por rol y versión). No toca la puerta, la acreditación ni los
cobros, y es la base de todo el onboarding.

---

## 6. Riesgos pendientes y rollback

- **Migraciones:** solo aditivas. Antes de cada una, `migration list` contra la hosteada: el repo y la base pueden estar desfasados. No aplicar `20280101` hasta resolver C1. `20280103` y `20280105` solo con el motor probado.
- **Flags:** todo lo nuevo de UI detrás de flag o en ruta nueva. Para volver atrás se apaga el flag; el código queda.
- **Sesiones paralelas:** hay otra sesión trabajando en el repo y 7 worktrees. Siempre `fetch` antes de integrar y cherry-pick si dev ya tiene la rama squasheada. Nunca `git stash`.
- **Rollback de deploy:** redeploy del commit anterior en Vercel. Las migraciones aditivas no necesitan revertirse; si una falla, se revierte con una migración inversa explícita, nunca editando una ya aplicada.
- **Lo que esta auditoría no verificó:** el estado real de la base hosteada (migraciones y flags), las métricas de rendimiento y el render visual de cada pantalla. Esto último queda para la auditoría visual de cada fase, sobre el dev server o Storybook.

---

## 7. Avance (07/12)

**Fase 00: hecha**
- C3 confirmado con datos y corregido en el libro y el cierre por evento (§2.1).
- Runbook del día del evento (`EVENT_DAY_RUNBOOK.md`):
  - sin señal solo vale el QR; el código dictado y el `TCK-…` no se validan;
  - no admitir por búsqueda sin señal en el panel;
  - no reemitir con la puerta abierta;
  - usar los KPI de personas del Command Center;
  - no practicar con entradas de prueba;
  - cuidar el almacenamiento del teléfono;
  - corregir la capacitación del video offline.
- Docs desactualizados corregidos: `ACCREDITATION_SECURITY.md`, `ACCREDITATION_ENGINE.md` §13, `TICKET_CREDENTIALS.md` (A5 y §12.5) y `PRODUCTION_READINESS.md` (escenarios 15 y 38).

**Fase 08a (base del aprendizaje): hecha, sin tocar pantallas congeladas**
- **Anclas estables:**
  - Todos los pasos de los tours usan `data-tour`, salvo 9 blancos en pantallas congeladas (puerta, Command Center, cobros), listados en `FROZEN_TOUR_TARGETS`.
  - Test de contrato `tests/adminTourAnchors.test.js`: falla si un paso usa un selector frágil o un `data-tour` que no existe en ningún componente.
  - Ese test destapó un paso roto: el de **combos en Precios** apuntaba a `pricing-combo-title`, que no existe, y se salteaba siempre. Ahora señala el bloque de códigos (los combos se crean ahí) y el texto lo aclara.
- **Persistencia por rol y versión:**
  - `shared/uiTours.js` define la marca `tour:admin.<rol>@<versión>`.
  - El server solo escribe la del rol de la sesión y la versión vigente.
  - `admin_tour` sigue contando como v1 vista, así que a nadie se le vuelve a mostrar.
  - El recorrido vuelve una vez si cambia el rol o si se sube `ADMIN_TOURS_VERSION`.
- **Migración `20280106100000_account_ui_flags_tour_versions.sql`: sin aplicar.** Es aditiva: solo amplía el `check` de `flag`. Mientras no se aplique, el server no puede guardar la marca nueva. El cliente lo recuerda en el navegador para no repetirlo, pero en otro dispositivo el recorrido puede volver a aparecer una vez.
- **Verificación:** `npm run lint` sin errores (las advertencias ya estaban); `test:unit` 820 archivos y 7247 tests en verde; `test:storybook` 169 archivos y 642 tests en verde; `npm run build` OK. No hubo revisión visual en el navegador: los cambios no alteran el render, salvo que el paso de combos ahora aparece.
