# Ciclo de vida del QR — auditoría 08/12/2026

Auditoría de la misión "Enterprise QR Lifecycle 3.0", hecha sobre el código, el SQL y la base
hosteada real, no sobre la documentación previa. El Pitbull Classic es el 12 y 13/12: el plan
separa lo que conviene antes del evento de lo que va después (§35 de la misión).

## Actualización 10/12/2026 (lee esto primero)

**La §0 quedó vieja.** Al 10/12 la base hosteada tiene **todas** las migraciones 2028 hasta
`20280116110000` (verificado con `schema_migrations` y `pg_get_functiondef`, no con notas). El
código que corre sigue siendo `main`. Con eso:

- **H1, H3 y la regla "una persona por compra" están activas en la base real**
  (`20280113100000`, `20280115100000`). Las pruebas `ticket_first_entry_day_flow`,
  `ticket_chosen_day_flow`, `ticket_bundle_entry_day_flow` y
  `ticket_bundle_one_entry_per_person` pasaron contra la base real dentro de una transacción con
  rollback: un pase de 1 día que entró el sábado queda rechazado el domingo, aunque se fuerce.
- **H4** está cubierto por `20280116110000` (el reembolso con otro pago en curso devuelve las
  entradas a `pendiente_pago`).

### Auditoría de `dev` del 10/12 (rama `fix/qr-flujo-dev`)

Cuatro revisiones independientes (compra y emisión, billetera del titular, puerta con señal,
puerta sin señal), con cada hallazgo verificado en el código antes de corregirlo.

| Hallazgo | Arreglo | Prueba |
|---|---|---|
| Planilla en papel cargada **otro día**: quedaba "a revisión" pero no trababa el día de un pase de 1 día; podía volver a entrar | `POST /checkin/paper` llama a `staff_lock_ticket_day_from_paper` (la RPC ya estaba en la base y nadie la llamaba). El panel avisa si no se pudo trabar | `paperDigitization.test.js` |
| Lista del puesto de Seguridad bajaba hash y últimos 4 del DNI y número de socio, aunque el puesto no busca por DNI | `stationCheckinAllowlist` los saca; ETag propio del puesto | `doorPrivacy.test.js` |
| `409 operation_pending` (motor idempotente) se tomaba como rechazo y no se reintentaba | `isPendingOperation`: se propaga y se reintenta con la misma clave; resultado "incierto" | `doorIdempotencyKey.test.js` |
| Puesto: un escaneo con cola pendiente podía adelantarse a la cola; el pendiente de un kiosco no se reconocía | Se vacía la cola antes de escanear y se reusa el pendiente | suites del puesto |
| Ingreso **forzado** no quedaba en la memoria local del panel (un segundo escaneo sin señal lo dejaba pasar) | `handleForceCheckIn` registra el ingreso como los demás | suites del panel |
| Copia del QR sin señal: un pase de 1 día ya usado ayer seguía mostrándose como válido | La copia guarda vigencia y uso y descarta lo vencido; nota "vale solo el día que entraste" | `offlinePassCopy.test.jsx` |
| Billetera abierta a la medianoche seguía mostrando "vigente" | Recarga a las 00:00 de Argentina, al volver la señal y al volver a la pestaña; manda el vencimiento local | `buyerTicketsWallet.render.test.jsx` |
| Billetera leía el modo de vigencia **guardado al vender** y la puerta el **actual** del tipo | Se presenta con `ticket_types.qr_validity_mode` | `accountTicketsTypeMode.test.js` |
| Titular vinculado solo por DNI recibía la referencia de la compra (con el mail abre toda la compra en `/orders/lookup`) | `reference: null` para el rol asistente | `api.accountTickets.test.js` |
| Filas del panel sin `accessUsageMode`/`accessWindowKey`: un pase de 2 días quedaba como `once_total` en la cola local | Se copian a la fila | `checkinWorkspaceService.test.js` |
| Puesto sin señal: "lista de las 21:40" sin día, una lista de anoche parecía de hoy | `formatStampTime` agrega el día si no es de hoy | `doorClock.test.js` |
| **H6** | `createNativeQrDetector` (solo con `qr_code` en `getSupportedFormats()`), y paso a jsQR tras 20 fallos seguidos de `detect()` | `nativeQrDetector.test.js` |
| **H7** + carreras de compra | `20280117100000`: la reapertura bloquea el evento antes de contar el cupo; un comprobante no revive una orden cerrada; no se aprueba una orden sin entradas por pagar; las órdenes de MP rechazadas y vencidas liberan cupo | `ticket_capacity_and_proof_races.sql` (ensayada en la base real con rollback, **sin aplicar**) |

| **H10** | Candado por referencia en el botón y, en el servidor, uno por cuenta y evento mientras el pedido está en curso (409 `test_ticket_in_flight`) | `api.ticketOrderLifecycle.test.js` |
| Enlace del mail sin revocar | La firma `k` suma las reemisiones de la compra (`credential_generation`). Sin reemisiones queda igual, así que los mails ya enviados siguen abriendo; al reemitir, el enlace viejo deja de abrir y el reenvío sale con el nuevo | `ticketOpenLink.test.js`, `api.ticketResend.test.js` |

Sigue abierto y documentado:
- **H2:** la puerta trata el pase de 1 día como "necesita señal" en el panel y en el puesto, así que el riesgo queda en el plan B.
- **H5:** solo aplica con el motor. Reusar la clave del intento en vivo no alcanza: la huella del motor incluye `offlineScannedAt` y daría `idempotency_conflict`. Hay que consultar `staff_get_checkin_operation` antes de reencolar.
- **El pase estático de Google Wallet.**
- **El reembolso parcial.**
- **El comprobante de pago que reintenta el outbox después de una reemisión:** sale con el enlace sin reemisiones, que no abre y pide el mail. Nunca abre de más.

## 0. Qué corre de verdad en producción

Es lo más importante del informe: casi todo lo que `dev` trae para la puerta **no está activo**.

| Capa | Estado al 08/12 |
|---|---|
| Código del servidor y del sitio | `main`, revertido en #119. `dev` va 70+ commits adelante. |
| Base hosteada | Faltan 13 migraciones: `20271211100000`, `20280101`–`20280108`, `20280110`, `20280112100000`, `20280112120000` y la nueva `20280113100000`. |
| Firma PT1 (Ed25519) | Código listo en `dev`. Apagada: sin `PLU_TICKET_SIGNING_KEYS` y sin `20280101`. |
| Motor de acreditación idempotente | Código listo en `dev`. Apagado: sin `ACCREDITATION_ENGINE=on` y sin `20280103`. |

Verificado contra la base con `supabase migration list` y con `pg_proc` y `information_schema`
(no solo el registro de migraciones). Las tablas `checkin_operations` y `audit_ledger` no existen;
`staff_check_in_ticket` es la versión de `20271220100000`.

Ningún cambio de este informe llega a la puerta del Pitbull sin desplegar `dev → main` y aplicar
migraciones. El usuario decidió (08/12) **no** desplegar ni migrar antes del evento.

## 1. Ciclo y responsables

```
Compra ──► Pago ──► Emisión ──► QR ──► Distribución ──► Escaneo ──► Validación ──► Consumo ──► Cierre
create_     MP webhook /   (las entradas   ticket.qr_token   billetera, PDF,   AdminQrScanner,   staff_check_in_   check_ins       reconciliación
ticket_     IPN →          nacen con la    + gate_code       imagen, mail,     puesto de         ticket (lock del  (único por      (nuevo: script
order_v3    apply_ticket_  orden, en       (XXX-XXX)         copia sin señal   Seguridad,        juego, pago,      entrada y       de solo lectura)
            mercado_pago_  pendiente_pago)                                     lista offline     vigencia, zona)   jornada)
            payment; manual:
            staff_approve_ticket_order
```

## 2. Matriz de invariantes

"Prod" es la base y el código que corren hoy; "dev" es con todas las migraciones aplicadas.

| # | Invariante | Prod | Dev | Garantía y evidencia | Prueba |
|---|---|---|---|---|---|
| I1 | Un derecho no se consume más veces de las adquiridas | Se cumple | Se cumple | Índice único `check_ins_ticket_access_window_key (ticket_id, access_window_key)`, verificado en la base; todos los escritores pasan por `staff_check_in_ticket` / `staff_force_check_in_ticket` / `staff_check_in_registration` | `concurrencyGuards.integration` (8 escaneos simultáneos), `ticketCheckinDuplicate.integration` |
| I2 | Una entrada flexible de 1 día no consume dos jornadas | **Parcial** | **Parcial** | Online: `lock_ticket_bundle_entry_day` traba el día del juego bajo lock. Ver H2 (offline cruzando medianoche) y H3 (ingreso forzado) | `ticket_first_entry_day_flow.sql` (manual, no corre en CI) |
| I3 | Una entrada de varios días conserva las jornadas restantes | Se cumple | Se cumple | Clave por fecha (`event_day:YYYY-MM-DD`) | `ticket_bundle_entry_day_flow.sql` (manual) |
| I4 | Descargar, imprimir o regenerar no crea derechos | Se cumple | Se cumple | PDF, imagen y copia sin señal muestran el mismo `qr_token`; regenerar (`staff_reissue_ticket_credential`) rota el token, no agrega filas | `ticketPdf.test.js`, `accreditationEngine.integration` |
| I5 | Un webhook duplicado no emite entradas duplicadas | Se cumple | Se cumple | Las entradas nacen con la orden; aprobar solo cambia el estado. Lock de la orden y `external_payment_id` único | `payment_state_machine.sql`, `ticketOrderIdempotencyRace.test.js` |
| I6 | Una acreditación manual no evade controles | **Parcial** | **Parcial** | Usa las mismas RPC. La planilla en papel pasa `zoneScope=null` (no valida la zona). Ver H1 (reapertura) | `api.ticketOrderLifecycle.test.js` |
| I7 | Un reintento no es una operación nueva | **Heurística** | Se cumple | Prod: un PLU06 se muestra verde solo si es de la misma cuenta y dentro de 15 s (panel), 120 s (puesto) o 60 s (offline). Dev: `checkin_operations` con clave persistida | `doorRetry.test.js`; `accreditationEngine.integration` (dev) |
| I8 | Un ingreso confirmado es durable | Se cumple | Se cumple | Insert dentro de la transacción de la RPC; la UI confirma recién con la respuesta | — |
| I9 | Auténtica no implica habilitada | Se cumple | Se cumple | PT1 verifica la firma y después la RPC valida pago, vigencia y zona | `stationSignedOffline.test.js` |
| I10 | Vigente no implica reingreso | Se cumple | Se cumple | No hay modelo de salida: una entrada por clave de ventana (ver H8) | — |
| I11 | Una entrada revocada se rechaza cuando se conoce la revocación | **Parcial** | **Parcial** | Online: `status='pagada'` releído bajo lock. Ver H4 (reembolso con otro pago pendiente). Offline: hasta que se refresca la lista | `ticket_order_lifecycle_flow.sql` |
| I12 | El frontend no es la autoridad de acceso | Se cumple | Se cumple | El veredicto offline es provisional y se reconcilia con la RPC | `offlineCheckinSync.test.js` |

## 3. Hallazgos verificados

Cada uno fue verificado en el código o en la base antes de entrar a este informe.

| # | Sev. | Hallazgo | Evidencia | Estado |
|---|---|---|---|---|
| H1 | Alta | Reabrir una orden que **el staff canceló** la volvía a habilitar con permiso de puerta (`admin.tickets.enable`) vía `/reopen` + `/approve` o `/settle`. "Rehabilitar" exige `admin.payments.approve` | `staff_reopen_cancelled_ticket_order` (`20271117100000`) no mira `cancelled_at`; solo `staff_cancel_ticket_order` lo marca | **Corregido en dev**: `20280113100000`, con caso en `ticket_expiry_holds_proof.sql`, que ahora corre en CI. Sin aplicar en la hosteada |
| H2 | Alta | Entrada "1 día a elección": un ingreso offline del día 1 sincronizado después de las 00:00 se descarta en el cliente (`previous_day`), la entrada nunca queda trabada y puede volver a entrar el día 2 | `src/services/offlineCheckinSync.js` (`syncEntry`); la guarda de mismo día del servidor solo aplica a `once_per_event_day` | Abierto. Mitigación operativa abajo; el arreglo toca la RPC (después del 13/12) |
| H3 | Media | Ingreso forzado por vigencia (`force='validity'`) sobre una entrada de 1 día no traba el día: la misma entrada vuelve a entrar otro día | `staff_force_check_in_ticket` vigente: el bloque de trabado está dentro de `if p_force <> 'validity'` | Abierto. Acción de supervisor, con motivo y auditada |
| H4 | Media | Reembolso con otro pago pendiente: la precedencia `aprobado > pendiente > reembolsado` deja la orden "pendiente" y las entradas `pagada` hasta que el otro pago vence | `apply_ticket_mercado_pago_payment` (`20260824110000`, vigente) | Abierto; **detectable** con el script nuevo. Hoy no hay casos |
| H5 | Media | Un timeout cuyo ingreso sí se registró se reencola con otra clave y al sincronizar aparece como doble ingreso (conflicto falso) | `offlineCheckinDb.js` (clave `localId` nueva), `offlineCheckinSync.js` | Abierto. Con el motor encendido, reutilizar la clave del intento en vivo |
| H6 | Media | `BarcodeDetector` sin verificar `getSupportedFormats()`: en un navegador que expone la API sin QR, la cámara dice "lista" y nunca lee | `AdminQrScanner.jsx` | **Corregido en `fix/qr-flujo-dev`** (10/12) |
| H7 | Baja | Las órdenes de MP rechazadas retienen cupo (`pendiente_pago`) | `expire_ticket_reservations` solo vence `creado`/`pendiente` | **Corregido en `fix/qr-flujo-dev`**: `20280117100000`, sin aplicar. **1 caso real**: TCK-00001045 |
| H8 | Info | No hay modelo de salida ni de presencia: no se puede mostrar la ocupación actual como exacta | Sin tabla ni RPC de salida | Por diseño. El tablero no debe presentar "ocupación" |
| H9 | Baja | Ruta `POST /checkin/by-ticket/:id` llamada por el cliente y sin implementar | `src/services/ticketApi.js`, sin ruta en `server/routes/tickets.js` | Solo se alcanza con la lista v2 (`20280101`, sin aplicar) |
| H10 | Baja | Doble clic en "Generar entrada de prueba" crea dos órdenes (DNI sintético aleatorio) | `POST /guests/:slug/test` | **Corregido en `fix/qr-flujo-dev`** (10/12) |
| H11 | Baja | Las funciones legacy `check_in_ticket(uuid,text)` y `check_in_registration(uuid,text)` siguen ejecutables por `service_role`, sin ventana ni zona; el servidor no las llama | `20260706030200` | Se revocan con `20280103` |

## 4. Reconciliación (nuevo, solo lectura)

`node scripts/ticket-reconciliation.mjs [--event <slug>] [--json]`. La lógica está en
`server/modules/ticketing/ticketReconciliation.js` (función pura, con tests en
`tests/ticketReconciliation.test.js`).

- **Qué detecta:**
  - QR habilitados en órdenes canceladas, reembolsadas o rechazadas.
  - Reembolso con entradas activas (H4).
  - Órdenes aprobadas sin entradas.
  - Entradas impagas en órdenes aprobadas.
  - Cupo retenido por órdenes cerradas (H7).
  - Entradas huérfanas o de otro evento.
  - Ingresos de entradas dadas de baja (dato para el cierre).
- **Qué no hace:** no corrige nada. Cada hallazgo dice si la corrección es mecánica o "requiere
  revisión".
- **Salida:** termina con código 1 si hay hallazgos críticos.
- **Corrida contra la hosteada (08/12):** 126 órdenes, 180 entradas, 37 pagos, 0 ingresos.
  Resultado: **0 críticos**, 1 aviso (H7, TCK-00001045).

## 5. Antes del Pitbull (sin desplegar)

Lo que reduce riesgo sin tocar producción:

1. **Sincronizar antes de la medianoche del sábado (H2).** Cada puesto que trabajó sin señal tiene
   que vaciar su cola de pendientes antes de la medianoche del sábado 12 al domingo 13 (las entradas de 1 día del Pitbull son `first_entry_day`, verificado en la base). **Hecho (08/12):** está en
   `docs/PLAN_B_PUERTA.md` (Nivel 2, Nivel 3, Prohibido y "Cierre de cada jornada").
2. **No forzar vigencia sobre entradas de 1 día (H3)** sin pedir al supervisor que verifique que no
   ingresó el otro día. **Hecho:** en "Prohibido" del plan B.
3. Correr `scripts/ticket-reconciliation.mjs --event pitbull-classic-2026` el viernes 11 y al
   cierre de cada jornada.
4. Decidir qué hacer con TCK-00001045: pasarla a `cancelada` libera un lugar.
5. Dar de baja las cortesías "Demo" de Agustin Di Santo después del 11/12.

## 6. Requisitos de la misión: estado

Leyenda:

- **Existe**: implementado y verificado.
- **Existe (apagado)**: código listo, sin activar.
- **Parcial**: cubre una parte; la columna "Detalle" dice qué falta.
- **Falta**: no hay implementación.

| § | Requisito | Estado | Detalle |
|---|---|---|---|
| 3 | Invariantes con pruebas | Parcial | Matriz arriba. Pruebas SQL de jornada existen pero no corren en CI (solo `athlete_gate_code_flow` y, desde hoy, `ticket_expiry_holds_proof`) |
| 4 | Emisión idempotente | Existe | I5. Webhook con HMAC y relectura a MP (monto, moneda, referencia, cobrador) |
| 5 | Reconciliación de emisión | Parcial | Detector de solo lectura nuevo. Falta la corrección auditable con dry-run y un job programado |
| 6 | Criptografía (Ed25519, rotación, revocación) | Existe (apagado) | PT1 en `shared/ticketCredential*.js`; parser estricto, sin fallback inseguro. Activación después del 13/12 (decisión del 07/12) |
| 7 | Rendimiento de generación del QR | Existe | QR vectorial en el PDF; caché de imagen por texto; carga diferida de jspdf, html2canvas y qrcode |
| 8 | Calidad física del QR | Parcial | Zona de silencio de 4 módulos y alto contraste. El QR de marca con logo no lo lee jsQR (#112). Falta prueba en teléfonos reales |
| 9 | Pasaporte digital con estados | Parcial | La billetera separa pago, revelado, vigencia y uso (`holderCredentialState`). Faltan "en revisión" y "reembolsada" como estados visibles |
| 10 | QR dinámico | No se hace | Decisión del usuario (07/12): QR estático, como el Movistar Arena |
| 11 | Escaneo sin tocar | Existe | Cámara continua, deduplicación por código, linterna, entrada manual. Falta el selector de cámara y zoom (H6) |
| 12 | Detección de duplicados | Existe | Ventana de 2,2 s por código, single-flight y secuencia contra respuestas viejas. Falta la secuencia en el resultado de admisión |
| 13 | Máquina de estados explícita | Parcial | Flags ad hoc con timeouts acotados (4 s); sin estados infinitos. No hay una máquina formal |
| 14 | Motor central de políticas | Existe (apagado) | `staff_accredit` (`20280103`) con reevaluación bajo lock |
| 15 | Garantías transaccionales | Existe | Locks por fila del juego de entradas, índices únicos e idempotencia de compra. Sin locks globales |
| 16 | Canje por jornada y vigencia | Parcial | H2 y H3. Las jornadas cortan a las 00:00 de Argentina: una jornada que pasa la medianoche cuenta como el día siguiente |
| 17 | Cuenta regresiva compartida | Parcial | Hay reloj corregido con el servidor para la cola offline. No hay un proveedor único en tablas |
| 18 | Presencia y reingresos | Falta | H8. Requiere definir la política de salidas con el usuario |
| 19 | Detección de fraude | Parcial | `scan_events` con huellas y motivo de rechazo. Faltan reglas de anomalía y agrupación de alertas |
| 20 | Preparación del dispositivo | Parcial | El puesto valida sesión, evento y acceso, y descarga la lista. Falta el "escaneo de prueba sin consumo" |
| 21 | Motor offline adaptativo | Parcial | Lista versionada con huellas, cola durable por cuenta y manifiesto firmado (solo PT1). Detección de red por `navigator.onLine` |
| 22 | Resultados ambiguos | Parcial | Prod: heurística por cuenta y ventana. Dev: `staff_get_checkin_operation` existe, pero el cliente no la consulta (H5) |
| 23 | Centro de incidencias | Parcial | Reporte de incidencias desde el puesto (`/checkin/incidents`) y búsqueda en la mesa. Falta el módulo de resolución |
| 24–26 | Command Center, filtros, tiempo real | Parcial | Tablero del evento (`20271221100000`), cambios en vivo (`credential_live_sync`), filtros del check-in |
| 27 | Observabilidad | Parcial | `Server-Timing` en `/checkin/station` y telemetría de veredictos. Faltan tiempos del cliente y p95/p99. La cola local de telemetría guarda el token en claro |
| 28 | Capacidad de filas | Falta | Sin conteo de gente en espera: no se inventa |
| 29 | Documentos verificables | Existe | Certificados Ed25519 y `/verificar` (falta `PLU_SIGNING_KEYS` en prod) |
| 30 | Exportaciones y contingencia | Existe | Planillas de puerta (7 columnas), snapshot de exportación (`20271231100000`), PDF por entrada |
| 31 | Academia | Existe | Tutoriales grabados de la app real (`scripts/record-*-tutorial.mjs`) |
| 32 | Cierre del evento | Parcial | Detector nuevo y cierre del libro de caja. Falta el informe de cierre de acreditación |
| 33 | Testing adversarial | Parcial | Concurrencia e idempotencia contra base real en CI. Faltan: offline cruzando medianoche, forzado en 1 día y carga sostenida reciente |
| 34 | Presupuestos de rendimiento | Sin medir | Hay una prueba de carga con pgbench (07/12) para la traza. No hay p95 medido del check-in |
| 35 | Migración y compatibilidad | Se cumple | Ningún cambio invalida QR existentes. Todo lo nuevo es aditivo o con flag |

## 7. Después del 13/12, por prioridad

1. Desplegar `dev → main` con las migraciones en orden. Activar el motor (`20280103`) y verificar
   I7 con escaneos reales.
2. **H2:** que la sincronización offline de una entrada de 1 día trabe el día del escaneo
   (`offlineScannedAt`) en lugar de descartarla o trabar el de hoy. Sumar un test SQL que cruce la
   medianoche y correrlo en CI.
3. **H3:** el ingreso forzado sobre una entrada de 1 día traba el día igual (o lo exige explícito).
4. **H4:** precedencia de estados por pago (un reembolso revoca si no queda otro pago aprobado),
   re-emitida desde `20271211100000`.
5. **H5:** el reencolado reutiliza la clave del intento en vivo, y el cliente consulta
   `/checkin/operations/:key` antes de mostrar "ya ingresó".
6. **H6:** `getSupportedFormats()` y fallback a jsQR si `detect()` falla de forma repetida.
7. Correr en CI las pruebas SQL de jornada (`ticket_first_entry_day_flow`,
   `ticket_bundle_entry_day_flow`, `ticket_chosen_day_flow`).
8. Política de salidas y reingresos (H8), definida con el usuario antes de construir presencia.
