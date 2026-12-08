# Fase 04 — Revisión adversarial del flujo de QR y acreditación

Fecha: 06/12/2026, sobre `dev` en `912f9fc7` (fast-forward de `origin/dev`).
Revisa lo entregado en las fases 02 ([TICKET_CREDENTIALS.md](./TICKET_CREDENTIALS.md))
y 03 ([ACCREDITATION_ENGINE.md](./ACCREDITATION_ENGINE.md)) sin dar por buenas
sus conclusiones.

## 0. Alcance real y límites (leer primero)

- **Postgres local no disponible en esta sesión:** Docker Desktop no levantó el
  engine. Por eso **no se re-ejecutaron** contra una base:
  - las pruebas de concurrencia A–O;
  - la carga de 10–250 rps;
  - el caos.

  Las cifras de §11 de ACCREDITATION_ENGINE.md son del equipo y **no fueron
  verificadas acá**.
- **Lo que sí se verificó:**
  - lectura de código y SQL;
  - suites unitarias completas;
  - repros con scripts sobre los módulos reales, con IndexedDB y API simulados;
  - un test de regresión por cada arreglo, comprobado en los dos sentidos: falla sin el arreglo y pasa con él.
- **Estado de producción, según los docs del equipo** (no se tocó la base real):
  - las migraciones `20280101`–`20280104` no están aplicadas;
  - `ACCREDITATION_ENGINE` está apagado;
  - no hay claves `PLU_TICKET_SIGNING_KEYS`.

  Hoy producción opera con el QR viejo y `staff_check_in_ticket` directo.

## 1. Hallazgos

| # | Sev. | Hallazgo | Estado |
|---|---|---|---|
| H1 | **P1** | `runDoorAdmission` (`src/services/doorRetry.js`): si el intento 1 fallaba con 429/5xx, el intento 2 tomaba como "propio" **cualquier** PLU06 de la misma cuenta, sin cota de tiempo. Las cuentas de puerta se comparten entre teléfonos, así que la captura de un QR que entró hace horas salía en **verde** (segundo ingreso). | **Corregido**: el ingreso tiene que ser posterior al arranque del intento (reloj de puerta, tolerancia de 15 s). Test: `tests/doorRetry.test.js` "regresión: tras un 429…" |
| H2 | **P1** (latente: sólo con el motor encendido) | La cola offline cerraba `409 operation_pending` como **rechazo final**. Borraba la entrada y levantaba la marca local, aunque la operación podía commitear. `idempotency_conflict` también levantaba la marca. | **Corregido** (`src/services/offlineCheckinSync.js`): `operation_pending` reintenta con la misma clave y `idempotency_conflict` queda como conflicto sin levantar la marca. Tests: `tests/offlineCheckinSync.test.js` "regresión: …" |
| H3 | P2 | Con el motor, un PLU06 de la misma cuenta en el sync se tomaba como "propio" aunque viniera de **otro teléfono**. El propio ingreso vuelve como replay 200 bajo la misma clave, así que ese PLU06 es otro ingreso. Se escondía un doble ingreso del log de conflictos. | **Corregido**: PLU06 con `accreditation` (motor) es siempre conflicto. Mismo archivo de test |
| H4 | P2 | Revocación vs. ingreso en vuelo: `staff_check_in_ticket` y `staff_force_check_in_ticket` buscan el `qr_token` **sin lock** y bloquean después. Una reemisión con rotación que commitea en el medio deja entrar el QR revocado. El motor lo cerraba sólo para pedidos con `Idempotency-Key`, y **ningún escaneo en vivo la manda** (H6). | Migración `20280105100000` escrita. **Ensayada el 06/12 en la base real dentro de una transacción con ROLLBACK**: las 7 sentencias y el bloque de verificación corren; contra las funciones vigentes en producción sólo agrega las 4 líneas del chequeo (0 quitadas) en las dos funciones; la base quedó idéntica tras el ROLLBACK. Sin aplicar. Falta probar su comportamiento en concurrencia (Docker) |
| H5 | P2 | Anti-rollback del manifiesto offline: cualquier rechazo **borraba** la marca de agua, así que el segundo reenvío del mismo manifiesto viejo entraba (repro: aceptar nuevo → viejo rechazado → viejo **aceptado**). | **Corregido** (`src/services/stationSignedOffline.js`): la marca se conserva con `usable:false` y la secuencia guardada nunca baja. Test: `tests/stationSignedOffline.test.js` "regresión: reenviar…" |
| H6 | P2 | Ningún ingreso **en vivo** manda `Idempotency-Key`: ni el panel (QR, DNI, código), ni by-ticket, ni el atleta, ni el puesto de Seguridad. Sólo las colas offline la mandan. Aunque se encienda el motor, el camino en vivo sigue sin idempotencia de punta a punta. | **Corregido**: `runDoorAdmission` genera una clave `door:<uuid>` por admisión y la pasa a los 3 intentos (los 5 llamadores de `useCheckInWorkspace.js`, las acciones de `useAppData.js`, by-ticket). El puesto guarda la clave con el escaneo en duda (también en `sessionStorage`) y la reusa al reescanear. `409 operation_pending` se reintenta; `credential_reissued` se muestra como inválida e `idempotency_conflict` como servicio no disponible, nunca "sin pago". Con el motor apagado, el servidor ignora la clave. Test: `tests/doorIdempotencyKey.test.js` |
| H7 | P2 | Un keyring con `verifyUntil` o `status` inválido hacía **tirar** al proveedor en cada pedido, y "Mis entradas" pasaba a responder 500 en vez de caer al QR viejo. | **Corregido** (`ticketSigningKeys.js`): el registro entra en el mismo fail-closed. Test: `tests/ticketCredentialService.test.js` "regresión: un verifyUntil…" |
| H8 | P2 (tests) | 20280103 revoca el INSERT de `service_role` sobre `check_ins`, pero tres specs e2e insertan ahí directo: `ticket-bundle-entry-day:293`, `ticket-first-entry-day:290` y `ticket-gate-code:238`. Con la migración aplicada deberían fallar. | **Corregido sin ejecutar** (sin Docker): `seedHistoricalCheckIn` en `e2e/local-supabase.js` escribe el ingreso histórico con el usuario dueño del Postgres local; sólo acepta localhost. No se re-otorga INSERT a `service_role` |
| H9 | P2 | La cola offline no tiene dueño. Cerrar sesión conserva la cola, pero **borra el log de conflictos**. Con otra cuenta, el reenvío cae bajo otro actor (clave nueva). | **Corregido (cliente)**: cada ingreso encolado guarda `ownerId` (id de la sesión, `src/lib/offlineCheckinOwner.js`, que fija `setSession` de `useAppData.js`) además de su `eventSlug`. La cola sólo manda lo de la cuenta con sesión (`listPending` y el drenado de `offlineCheckinSync.js`, también con el transporte del puesto); lo de otra cuenta queda retenido para su dueño y sigue bloqueando el QR en el teléfono (`findLocalAdmission` mira la cola entera). El chip "por sincronizar" (`DoorPendingSync`) dice cuántos ingresos son de otra cuenta, sin nombres ni códigos. El log de conflictos ya no se borra al salir: queda con su dueño, sin QR, QR firmado ni huella (se limpian también los viejos). Ingresos viejos sin dueño: los **adopta la primera cuenta que sincroniza ese evento** y quedan suyos (retenerlos sin una pantalla para liberarlos dejaba ingresos reales sin llegar al servidor; lo peor de adoptar es atribuirlos a otra cuenta, que era el comportamiento anterior). Una excepción que suma otra cuenta es un pedido suyo (H10: `localId` nuevo). Regresión: `tests/offlineCheckinOwner.test.js` (8 de 11 fallan sin el arreglo) y `tests/doorPendingSyncHeld.test.jsx`. Pendiente servidor: el actor real es la cookie, compartida entre pestañas; para cerrarlo del todo, que el sync mande el `ownerId` esperado y el servidor rechace si no coincide con la sesión |
| H10 | P2 | Excepción forzada encolada: parchea `force`/`reason` sobre la misma `localId`. Si el primer envío ya quedó guardado, vuelve `idempotency_conflict`. | **Corregido**: `localId` nuevo al sumar la excepción. Regresión en `tests/offlineCheckinAllowlist.test.js` (falla sin el arreglo) |
| H11 | P3 | Lo guardado en IndexedDB (filas de la lista y claves públicas) no se re-verifica al escanear. Quien tiene el teléfono puede editarlo. El servidor lo rechaza al sincronizar. TICKET_CREDENTIALS.md A6 lo da por mitigado, y no lo está del todo. | **Aceptado y documentado**: fila A6b nueva en `docs/TICKET_CREDENTIALS.md`. Quien tiene el teléfono ya decide quién pasa; la garantía es el servidor al sincronizar |
| H12 | P3 | Lectores inconsistentes. `normalizeGateCode` se evalúa antes que PT en preview/checkin (`PT2:ABC` → código de puerta). Faltan invisibles (`⁠`, `‎`, `‏`, `᠎`). | **Corregido**: lo firmado se evalúa antes que el código de puerta en `/checkin/:code` y preview; set de invisibles unificado (U+180E, U+200B–200F, U+2060, U+FEFF, U+00A0) en servidor y lectores. Regresiones en `tests/api.ticketSignedCredential.test.js` y `tests/ticketCredential.test.js` |
| H13 | P3 | El registro acepta claves Ed25519 de orden chico. Con la identidad, una firma trivial verifica para cualquier cuerpo, pero eso exige configurar esa clave. | **Corregido**: `isSmallOrderEd25519Key` rechaza los puntos de orden chico (con y sin bit de signo) al armar el registro; 0 falsos positivos en 2000 claves reales. Regresión en `tests/ticketCredential.test.js` |
| H14 | P3 | En el puesto y su sync, el motor no recibe `expectedGeneration` del PT1. Una reemisión **sin** rotar el token en plena carrera no se detecta. Con rotación (el default) sí se detecta. | **Corregido**: la generación del PT1 viaja a `staff_accredit` desde el puesto en vivo y desde el sync. Regresión en `tests/api.stationSignedSync.test.js` (falla sin el arreglo) |

## 2. Invariantes: matriz de evidencias

Leyenda:
- **OK-c**: sostenido por código y test unitario en esta sesión.
- **OK-eq**: sostenido por tests del equipo sobre Postgres, no re-ejecutados.
- **ROTO→arr.**: se rompía, arreglado y con regresión.
- **ABIERTO**: sigue sin resolver.

| Invariante | Implementación | Archivo | Test | Estado | Riesgo residual |
|---|---|---|---|---|---|
| No se falsifica sin clave autorizada | Ed25519, kid y contexto dentro de lo firmado, JWK con `d` rechazada | `shared/ticketCredentialVerifier.js` | `ticketCredential.test.js` (vectores RFC 8032, fuzz 20k); repros del revisor | OK-c | H13 (config) |
| Firma inválida no entra por legacy | `PT<n>:` siempre va al verificador; el ticketId no es el qr_token | `shared/ticketCredential.js`, `tickets.js:3409` | idem | OK-c | H12 (rechazos, no admisiones) |
| Operador no emite entradas | El puesto sólo tiene públicas; la reemisión pide `admin.events.write` | `ticketCredentials.js` | "dispositivo con sólo públicas" | OK-c | Servidor comprometido = firma (doc §12.1) |
| No acredita otro evento | `assertScannerEvent`, `stationEvent`, pre y poschequeo en `staff_accredit` | `tickets.js`, `20280103` | I-4 (equipo) | OK-c / OK-eq | — |
| Revocada no entra después de su commit | Lock de fila + estado; **token después del lock** | `20280105` (nuevo) | caos `interleave` (equipo, sólo motor) | **ABIERTO hasta aplicar H4** | ms de ventana con reemisión concurrente |
| Uso único: un solo consumo efectivo | Índice único `(ticket_id, access_window_key)` + `lock_ticket_bundle` en orden de id | `20271220`, `20271203` | A/B/1000 (equipo) | OK-eq | No re-ejecutado acá |
| Timeout no duplica / reintento = resultado original | `checkin_operations` en la misma transacción; clave por admisión en vivo y en cola | `20280103`, `doorRetry.js` | F/H (equipo); `doorIdempotencyKey.test.js` | OK-eq (base) + OK-c (cliente) | Necesita el motor encendido |
| Reintento en vivo no muestra verde un doble ingreso | Cota temporal del "propio ingreso" | `doorRetry.js` | `doorRetry.test.js` | ROTO→arr. (H1) | Dos teléfonos con la misma cuenta y la misma captura en < 15 s |
| No confirmada no se muestra como exitosa | Timeout → cola/incierto; `operation_pending` → reintento | `useCheckInWorkspace.js`, `offlineCheckinSync.js` | `offlineCheckinSync.test.js` | ROTO→arr. (H2) | — |
| Evento duplicado no cuenta dos veces | Avisos sin datos; los tableros releen la foto | `useBroadcastTopic.js` | revisión del cliente | OK-c | Aviso perdido: hasta 30 s viejo (P3) |
| Caída de caché/realtime no rompe integridad | La base es la única autoridad | — | — | OK-c | — |
| Copia del QR no da nuevo derecho | Las mismas RPC e índice para legacy y PT1 | `ticketCredentialService.js` | `api.ticketSignedCredential` | OK-c | Offline sin particiones: un ingreso por puesto (doc) |
| Migrada y legacy no se consumen por separado | PT1 → mismo `qr_token` → misma fila | idem | "termina en el mismo qr_token" | OK-c | — |
| Manifiesto viejo no vuelve | `sequence` monotónica, marca persistente | `stationSignedOffline.js` | `stationSignedOffline.test.js` | ROTO→arr. (H5) | H11 |
| Sin deadlocks entre escritores | Ingreso, reemisión y cancelación bloquean en orden de id | `lock_ticket_bundle`, `20280102` | revisión de SQL; 0 deadlocks (equipo) | OK-c / OK-eq | — |

## 2b. Otros resultados de la sesión

- 4 historias de `SecurityStationPage.stories.jsx` fallan por timeout (10 s) **también con el código de HEAD**: es un problema previo, no de estos cambios.
- `secretOfferCodeRedeemer.render.test.jsx` falla de forma intermitente (timeout de UI), ajeno al flujo de QR.
- Docker Desktop: falta la distro WSL `docker-desktop` y el engine no arranca, ni siquiera tras `wsl --shutdown` y relanzar. Se arregla desde Docker Desktop (Troubleshoot → Reset/Repair).

## 3. Rendimiento

No se midió la base en esta sesión. Criptografía (`node scripts/bench/ticketCredentialBench.mjs`, PC de desarrollo con ruido de vitest en paralelo):
- verificación WebCrypto: p50 3,4 ms, p95 13,7 ms;
- pipeline completo: p50 0,39 ms, p95 9,6 ms.

El objetivo de p95 < 30 ms se cumple en la PC. **No se midió en teléfonos**.

## 4. Veredicto

| Alcance | Veredicto | Condiciones |
|---|---|---|
| Operativo del 12–13/12 con el camino actual (QR viejo, motor apagado, sin PT1) | **CONDITIONAL GO** | 1) Desplegar los arreglos de cliente H1 (y H2/H3/H5/H7, inocuos con el motor apagado). 2) Aplicar `20280105` en la base real **después** de correrla en local con `supabase db reset` + caos `interleave`, con OK explícito. Si no se aplica, procedimiento: no reemitir credenciales durante la apertura de puertas. 3) Particionar puestos si se cae la red (doc del equipo §4). |
| Encender `ACCREDITATION_ENGINE` / emitir PT1 | **NO-GO** por ahora | H8 (e2e rotos), migraciones sin aplicar, concurrencia no re-verificada fuera de la máquina del equipo, PT1 sin medir en teléfonos ni impreso |

## 5. Comandos

```
npm run lint                     # 0 errores (warnings preexistentes)
npm run test:unit                # ver la respuesta de la sesión
npm run build
npx vitest run tests/doorRetry.test.js tests/offlineCheckinSync.test.js \
  tests/stationSignedOffline.test.js tests/ticketCredentialService.test.js
# Pendiente, con Docker:
MSYS_NO_PATHCONV=1 npx supabase db reset --local
node scripts/load/accreditation-chaos.mjs   # fases same / interleave / restart
```
