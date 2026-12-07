# Motor de acreditación transaccional (fase 03)

Cómo se garantiza que una credencial de un solo uso se consuma **a lo sumo una
vez**, con cualquier cantidad de puestos, reintentos e instancias del backend,
y qué se midió para sostenerlo. Complementa
[ACCREDITATION_SECURITY.md](./ACCREDITATION_SECURITY.md) (reglas de puerta,
privacidad, modo offline) y [EVENT_DAY_RUNBOOK.md](./EVENT_DAY_RUNBOOK.md).

> **Estado (06/12/2026).**
>
> Hecho y verificado contra un Postgres local:
> - migración `20280103100000_checkin_idempotent_operations.sql`;
> - módulo `server/modules/checkin/accreditationEngine.js`;
> - cableado en las rutas de puerta y en la cola offline;
> - tests unitarios, de rutas y de integración;
> - script de carga y caos.
>
> **El motor está apagado por defecto.** Se enciende con `ACCREDITATION_ENGINE=on` después de aplicar la migración en la base hosteada, y eso requiere OK explícito. Si se enciende sin la migración, la ruta lo detecta (función ausente) y sigue por el camino previo.

## 1. Inventario del stack (qué había antes de esta fase)

| Pieza | Dónde | Qué garantiza |
|---|---|---|
| Postgres (Supabase, instancia Nano) | hosteado | fuente de verdad única |
| PostgREST | delante de Postgres | una transacción por llamada RPC: commit si la función vuelve, rollback si falla |
| Express 5 en Vercel (serverless, `gru1`) | `server/` | sin estado; cualquier instancia atiende cualquier pedido |
| `staff_check_in_ticket` / `staff_force_check_in_ticket` | SQL | lock de la entrada y su juego (`lock_ticket_bundle`, orden por id), estado, vigencia, zona, insert con índice único y auditoría, todo en una transacción |
| `staff_check_in_registration` | SQL | lo mismo para atletas (`FOR UPDATE` de la inscripción) |
| Índice único de `check_ins` por `(ticket_id \| registration_id, access_window_key)` | SQL | **la** garantía de uso único: un bug de aplicación no puede dejar dos filas |
| `domain_audit_logs` | SQL | asiento de auditoría dentro de la misma transacción del ingreso |
| Trigger `check_ins_realtime` → `realtime.send` | SQL | aviso escrito en `realtime.messages` **dentro** de la transacción: sólo existe si el ingreso commitea |
| `checkin_scan_events` | SQL | rastro de intentos (telemetría), único por `(device_id, client_id)` |

No se agregó ninguna pieza de infraestructura (ni Redis, ni colas, ni
microservicios). El motor es una tabla, tres funciones SQL y un módulo Node sin
estado.

## 2. Modelo de dominio y unidad de consumo

| Concepto de la fase | En el código |
|---|---|
| Ticket | `tickets` (la compra; `qr_token` y la generación PT1 son sus representaciones) |
| Participant | el titular: `tickets.attendee_*` o el atleta de la inscripción |
| CompetitionRegistration | `event_registrations` |
| AccessEntitlement | entrada (o inscripción) × ventana de acceso: `resolve_ticket_type_access_window` → `access_window_key` |
| Accreditation | una fila de `check_ins` |
| ScanAttempt | `checkin_scan_events` |
| IdempotencyRecord | **`checkin_operations`** (nueva) |
| AuditEvent | `domain_audit_logs` |
| OutboxEvent | `realtime.messages` (escrita en la transacción, ver §7) |

**Unidad de consumo:** el par `(credencial, access_window_key)`.
- Entrada de un día o de uso total: un ingreso en total.
- Pase de varios días con `once_per_event_day`: un ingreso por día.
- Atleta: competidor y entrada en calor tienen ventanas propias.

**No** hay unicidad por persona. Una persona con dos credenciales del mismo juego entra con cualquiera de las dos: el juego se bloquea entero (`lock_ticket_bundle`), y el tablero cuenta personas aparte.

## 3. Invariantes y sus tests

| Id | Invariante | Cómo se garantiza | Test |
|---|---|---|---|
| I-1 | A lo sumo un consumo por unidad | índice único de `check_ins` + lock de fila | integración A/B/L; carga `same` (1000), `instances`, `distinct` (10k) |
| I-2 | Nada se confirma antes de ser durable | Express responde después de que PostgREST commitea; `synchronous_commit=on` | integración I; caos `restart` (acknowledged ⊆ persisted) |
| I-3 | Un reintento no crea un segundo consumo, y recupera el resultado original | clave única `(event, actor, device, key)` en `checkin_operations`, guardada en la misma transacción | integración F (100 reintentos), H (respuesta perdida tras commit); caos `restart` (`replayedAfterRetry`) |
| I-4 | Una credencial de otro evento no revela su estado | prechequeo y poschequeo de evento en `staff_accredit` | integración I-4 |
| I-5 | Misma clave con otro pedido = conflicto, nunca el resultado viejo | `request_hash` (sha256 del pedido canónico) | integración G |
| I-6 | Revocación y cancelación ganan sobre un ingreso en vuelo | mismo lock de fila; poschequeo de token/generación; cancelación bloquea antes de contar (20280102100000) | integración J/K; caos `interleave` |
| I-7 | El sync offline conserva los conflictos | una operación por clave y dispositivo, con su veredicto | integración O |
| I-8 | Ninguna ruta del backend escribe ingresos por fuera de las reglas | `service_role` sin INSERT/UPDATE/TRUNCATE sobre `check_ins`; `checkin_operations` sólo SELECT; operación completa inmutable (trigger) | integración I-8 |
| I-9 | Realtime nunca anuncia algo no commiteado | el aviso se escribe en la transacción; un rechazo deshace el subbloque, aviso incluido | caos `realtime` |
| I-10 | Sin PII en el registro de operaciones | `response` sólo con ids, hora, puerta y ventana; el token entra sólo al hash | integración I-9 |

## 4. La transacción (`staff_accredit`)

Aislamiento **READ COMMITTED** (el de PostgREST) con locks de fila. No hace falta
SERIALIZABLE:
- el conflicto se resuelve por un índice único y por locks explícitos sobre las filas que se leen y se escriben;
- no hay predicados de rango que proteger;
- SERIALIZABLE agregaría reintentos por falsos positivos en plena puerta.

```mermaid
sequenceDiagram
  participant P as Puesto / panel
  participant E as Express (cualquier instancia)
  participant DB as Postgres (staff_accredit)
  P->>E: POST escaneo + Idempotency-Key
  E->>E: firma PT1, rol, alcance del evento (fuera de la transacción)
  E->>DB: rpc staff_accredit(...)
  activate DB
  DB->>DB: INSERT checkin_operations ON CONFLICT DO NOTHING
  alt la clave ya existía
    DB-->>E: mismo hash → resultado guardado (replayed) · otro hash → IDEMPOTENCY_CONFLICT
  else clave nueva
    DB->>DB: subbloque: lock_ticket_bundle, estado, vigencia, zona, INSERT check_ins (único), auditoría, aviso realtime
    DB->>DB: poschequeo con la fila bloqueada: evento, token, generación
    DB->>DB: rechazo de negocio → se deshace sólo el subbloque
    DB->>DB: UPDATE operación = completed + veredicto
    DB-->>E: veredicto (COMMIT)
  end
  deactivate DB
  E-->>P: 200 / 4xx con el veredicto canónico
```

```mermaid
sequenceDiagram
  participant P as Puesto
  participant E as Express
  participant DB as Postgres
  P->>E: escaneo (clave K)
  E->>DB: staff_accredit(K)
  DB-->>DB: COMMIT (ingreso + operación K)
  DB--xE: la respuesta se pierde (red)
  E-->>P: 503 UNKNOWN_OUTCOME, retryable
  P->>E: reintento (misma clave K)
  E->>DB: staff_accredit(K)
  DB-->>E: ACCEPTED, replayed=true, el mismo checkIn
  E-->>P: 200 (sin segundo ingreso)
```

Pipeline (§8 de la fase) y dónde vive cada paso:

| # | Paso | Dónde |
|---|---|---|
| 1-3 | Recepción, sesión, rol y alcance del evento | Express (`doorGuard` / `stationGuard`, `assertEventSlugScope`) |
| 4 | Verificación de firma PT1 (Ed25519) | Express, fuera de la transacción (`signedTickets().resolve`) |
| 5 | Validación de la clave de idempotencia | Express (`readIdempotencyKey`) y SQL (check) |
| 6 | Reserva de la clave | `INSERT ... ON CONFLICT` |
| 7 | Replay o conflicto | `request_hash` |
| 8 | Lock de la credencial y su juego | `lock_ticket_bundle` |
| 9-12 | Estado, vigencia/ventana, día elegido, zona | RPC de ingreso existente |
| 13 | Consumo | `INSERT check_ins` (índice único) |
| 14 | Auditoría y aviso (outbox) | misma transacción |
| 15 | Veredicto guardado | `UPDATE checkin_operations` |
| 16 | Respuesta | Express, después del commit |

**Lo que queda afuera de la transacción:**
- La criptografía (verificación PT1).
- Las lecturas para mostrar: la foto y el nombre del puesto.
- La telemetría (`checkin_scan_events`).
- Los avisos a terceros.

Ninguna llamada externa ocurre con locks tomados. `lock_timeout = 3s` acota la espera por un lock; el cliente corta a los 6 s.

## 5. Conflictos: quién gana

Todos los escritores toman el mismo lock (la fila de la entrada, en orden de id
dentro del juego), así que la regla es siempre **el primero que commitea gana**
y el segundo ve el estado nuevo:

| Conflicto | Gana | Resultado del otro |
|---|---|---|
| Dos puestos, mismo QR | el primer commit | `ALREADY_CHECKED_IN` |
| Excepción manual (panel) vs. QR | el primer commit; el índice único es el mismo | `ALREADY_CHECKED_IN` |
| Reemisión (revocación) vs. ingreso en vuelo | la reemisión, si commitea antes | `REVOKED` (motor) / `INVALID_TICKET` si el token ya rotó |
| Cancelación / reembolso vs. ingreso | el primer commit; la cancelación cuenta los ingresos con el lock tomado | `CANCELLED`, o el asiento de cancelación registra el ingreso |
| Cambio de categoría / descalificación de un atleta | el primer commit (`FOR UPDATE` de la inscripción) | `NOT_ELIGIBLE` si la inscripción dejó de estar confirmada |
| Anulación de un ingreso | no existe borrado de ingresos fuera de las bajas de evento/atleta, que son SECURITY DEFINER | — |
| Sync offline de dos puestos | el primer sync | el otro queda guardado como `ALREADY_CHECKED_IN` con su propia operación |

## 6. Contrato de resultado

| Veredicto | Tipo | HTTP (camino con clave) | Reintentar |
|---|---|---|---|
| `ACCEPTED` | negocio | 200 | no |
| `ALREADY_CHECKED_IN` | negocio | 409 `PLU06` | no |
| `INVALID_SIGNATURE` | negocio (Express, antes del motor) | 400/404 según la ruta | no |
| `INVALID_TICKET` | negocio | 404 `PLU02` | no |
| `WRONG_EVENT` | negocio | 403 `event_scope` | no |
| `REVOKED` | negocio | 409 `credential_reissued` | no |
| `CANCELLED` | negocio | 409 `PLU05` | no |
| `NOT_ELIGIBLE` | negocio | 409 `PLU05`/`PLU14`/`PLU15` | no |
| `WRONG_GATE` | negocio | 409 `PLU16` | no |
| `OPERATOR_UNAUTHORIZED` | negocio (Express: guardas de rol) | 401/403 | no |
| `IDEMPOTENCY_CONFLICT` | cliente | 409 `idempotency_conflict` | no, con clave nueva |
| `OPERATION_PENDING` | técnico | 409 `operation_pending` | sí, misma clave |
| `TEMPORARY_FAILURE` | técnico: la base deshizo la transacción | 503 `temporary_failure` | sí, misma clave |
| `UNKNOWN_OUTCOME` | técnico: pudo haber commiteado | 503 `unknown_outcome` | sí, misma clave |

Los status y códigos son los que la puerta ya entiende; el veredicto canónico
viaja además en `accreditation` (`publicVerdict`). Un timeout nunca es
"inválida".

`TEMPORARY_FAILURE` sólo se usa para códigos que la base produce antes de
cualquier commit: 55P03, 57014, 40001, 40P01, 53xxx, PGRST000 y PGRST003. Una
conexión cortada (clase 08), un backend terminado (57P01), PGRST001/002 o un 5xx
sin código son `UNKNOWN_OUTCOME`. El caos `restart` lo justifica: en cada
corrida hubo un pedido que se cortó **después** del commit.

**Consulta de una operación:** `staff_get_checkin_operation(evento, operador,
dispositivo, clave)` (`getAccreditationOperation`). La ruta HTTP
`GET /checkin/operations/:key` va con el cableado (§13).

## 7. Idempotencia, outbox y realtime

- **Alcance de la clave:** `(event_id, actor_id, device_id, idempotency_key)`, con formato `[A-Za-z0-9._:-]{8,128}`. El cliente usa un UUID por escaneo; el sync offline usa el `clientId` local, que ya deduplica la telemetría.
- **Huella:** sha256 de `{kind, qrToken, registrationId, gate, zoneScope, force, reason, generation, extra}`. `extra` lleva por ejemplo el día offline: la misma clave con otra jornada es conflicto.
- **Estados:**
  - `processing` sólo existe dentro de la transacción que reservó la clave. Otro pedido con la misma clave espera en el índice único; si espera más de 3 s, recibe `OPERATION_PENDING`.
  - Un crash deshace la reserva: no quedan claves huérfanas en `processing`.
  - `completed` es inmutable (trigger).
- **Retención:** `staff_purge_checkin_operations(30)`, con un mínimo de 2 días. No está agendada todavía: va con el cableado, junto al job de ciclo de vida de seguridad.
- **Outbox:** el aviso realtime es una fila de `realtime.messages` escrita por el trigger dentro de la transacción del ingreso. Es el patrón outbox con la tabla que ya provee Supabase.
  - **Entrega al menos una vez, sin exactly-once.**
  - Si `realtime.send` falla, sólo emite un WARNING y no aborta el ingreso.
  - El aviso no trae datos: el cliente relee un snapshot, así que un aviso duplicado no cuenta dos veces.
  - El tablero cuenta personas desde `check_ins`, nunca desde los avisos.
- **Realtime en el cliente:** `useBroadcastTopic` y el Command Center.
  - Al reconectar o al volver a la pestaña, relee.
  - Agrupa ráfagas (contrapresión de 400 ms a 2 s).
  - Si el socket no conecta, sigue con polling.
  - Muestra "dato de hace N" cuando el snapshot envejece.
  - Perder el websocket no frena ningún ingreso.

## 8. Resiliencia

| Mecanismo | Estado |
|---|---|
| Timeouts | `lock_timeout=3s` en la función; abort de 6 s en el cliente Node |
| Reintentos | sólo con la misma clave; backoff con jitter en el cliente (los del script de caos son la referencia) |
| Rate limit | `staffLimiter` por cuenta, no por IP compartida (900/5 min), con store compartido entre instancias; por dispositivo: no existe |
| Circuit breaker / bulkheads | no se agregaron: Vercel aísla por invocación. Un breaker en serverless no comparte estado y abriría por instancia. El freno real es `lock_timeout` + `OPERATION_PENDING` |
| Graceful shutdown | no aplica a funciones serverless; un corte a mitad es `UNKNOWN_OUTCOME` y se resuelve con la clave |
| Health check | `/api/health` existente |
| Fail-closed | sin respuesta de la base no hay "pasa": el puesto cae a su modo offline provisional (ACCREDITATION_SECURITY.md §4), nunca a un ACCEPTED online |
| Interruptor | opt-in: `ACCREDITATION_ENGINE=on` lo enciende. Ausente u otro valor = camino previo, sin tocar la base |

## 9. Alta disponibilidad, RPO y RTO

Sin evidencia no hay números.
- **Durabilidad local:** `synchronous_commit=on`, `fsync=on`. Medido en la copia local.
- **Base hosteada:** **no verificado**. Es Supabase Nano, una sola instancia, sin réplica sincrónica conocida.
  - No se afirma **RPO cero**.
  - El RPO real depende del plan de backups/PITR del proyecto, que hay que confirmar en el dashboard.
- **RTO:** sin medición en la hosteada.
  - En local, un `docker restart` de Postgres en plena carga se recuperó en segundos.
  - Ningún ACCEPTED confirmado se perdió y todos los reintentos convergieron (§11).
- **Split-brain:** no puede haber dos autoridades online, porque hay una sola base. El riesgo de dos autoridades existe sólo offline (§10).

## 10. Modos offline

| Modo | Estado | Autoridad |
|---|---|---|
| Online autoritativo | vigente | la base, a través del motor |
| LAN autoritativo | **no existe** | — |
| Offline con particiones exclusivas | **no existe** | — |
| Offline provisional | vigente: puesto de Seguridad (plu-front-09) y cola del panel | el teléfono decide "pasa" con la lista; la base decide al sincronizar |
| Contingencia manual | vigente: planillas de papel + digitalización | la base, al cargar la planilla |

**Sync idempotente.** El sync de una cola offline pasa por el motor con el
`clientId` como clave. Si se pierde la respuesta, el reintento devuelve el
resultado original. Dos puestos con el mismo QR dejan un ingreso y un
`ALREADY_CHECKED_IN` guardado (I-7): el conflicto se preserva, no se pisa.

**Transferencia de autoridad (diseño, no implementado).** Un modo offline
autoritativo exigiría:
- una tabla `door_authority(event_id, partition, epoch, holder_device, expires_at)`;
- que la base entregue la partición (por ejemplo, entradas cuyo hash cae en el rango del puesto) con un `epoch` creciente;
- que el puesto firme sus ingresos con ese epoch;
- que el sync rechace un epoch viejo (fencing token).

No se implementa a seis días del torneo: el modo provisional + papel ya cubre
la caída de red, y una partición mal entregada es peor que no tenerla.

## 11. Pruebas y resultados medidos

### Unitarios e integración

| Suite | Resultado | Dónde |
|---|---|---|
| `tests/accreditationEngine.test.js` | 24/24 | contrato, clasificación de fallas, mapeo HTTP, sin PII |
| `tests/integration/accreditationEngine.integration.test.js` | 16/16, cuatro corridas seguidas | Postgres real (copia local), cuenta filas |

Escenarios de integración: A, B, F, G, H, I, I-4, J, K, L, O, I-8 e I-9.
- A: 2 a la vez.
- B: 100 a la vez.
- F: 100 reintentos con la misma clave.
- G: conflicto de huella (otro token, otra puerta, otro día).
- H: respuesta perdida tras commit.
- I: corte antes de llegar.
- I-4: evento y zona equivocados.
- J: reemisión, en serie y en 15 carreras.
- K: cancelación en 15 carreras.
- L: manual vs. QR.
- O: sync offline de dos puestos.
- I-8: privilegios.
- I-9: sin PII.

### Carga y caos (`scripts/load/accreditation-chaos.mjs`)

Entorno: Postgres 17 + PostgREST locales (Supabase CLI en Docker Desktop,
Windows 11), cliente Node 24 en la misma máquina, a través del módulo
`accreditationEngine.js`. **No incluye** la red ni Vercel: es el piso del
backend, no lo que ve el operador. Resultados del 06/12:

| Fase | Resultado |
|---|---|
| `same`: 1000 a la vez, una entrada | 1 fila, 1000 operaciones, 1 ACCEPTED + 999 ALREADY_CHECKED_IN, 0 deadlocks. En la primera pasada 764 pedidos no tuvieron respuesta: el gateway local corta con `UND_ERR_SOCKET` al abrir 1000 sockets desde un cliente. Reintentados con su clave, convergieron todos |
| `instances`: 4 procesos Node × 400 entradas, clave compartida entre procesos | 400 ingresos, máx. 1 por entrada, 400 operaciones de clave compartida, todas las respuestas de una clave con el mismo `operationId` |
| `distinct`: 10.000 entradas, 50 en vuelo | 10.000/10.000, 281/s, p50 144 ms, p95 417 ms, p99 630 ms, 0 deadlocks |
| `rps` 10 | p50 35, p95 86, p99 383 ms, 0 errores |
| `rps` 25 | p50 21, p95 44, p99 122 ms, 0 errores |
| `rps` 50 | p50 15, p95 23, p99 105 ms, 0 errores |
| `rps` 100 | p50 13, p95 27, p99 131 ms, 0 errores |
| `rps` 250 | p50 10, p95 25, p99 104 ms, 0 errores; 0 esperas de lock, 0 deadlocks, 0 rollbacks |
| `interleave` | motor: **REVOKED**, 0 filas. RPC previa sola: **admite** el token rotado (ver §12) |
| `realtime` | ACCEPTED +1 aviso; replay, ALREADY_CHECKED_IN y REVOKED +0 |
| `restart` con terminate de backends (1500) | 569 confirmados, 569 persistidos; reintentos → 1500/1500, 1 replay de un commit con respuesta perdida, máx. 1 fila por entrada |
| `restart` con reinicio de Postgres (1500) | 548 confirmados, 548 persistidos; reintentos → 1500/1500, 1 replay, máx. 1 fila por entrada |

- **Objetivos:** a tasa fija se cumplen p95 ≤ 300 ms y p99 ≤ 800 ms en todos los escalones (10 a 250 rps).
- **Saturación:** con 50 en vuelo sostenido (`distinct`), el p95 sube a 417 ms.
- **Fuera de alcance de esta medición:** la latencia de punta a punta (< 1 s) en producción. Agrega la red del puesto, Vercel y la región; se mide con `Server-Timing` en producción.
- **Sin repetir con el motor:** las mediciones con varias instancias reales de Vercel.

## 12. Riesgos residuales

1. **El camino sin clave** (clientes viejos, motor apagado) usa `staff_check_in_ticket` directo. Ahí una reemisión con rotación que commitea mientras el escaneo espera el lock no se detecta. Ventana: milisegundos; reproducido en `interleave`. El motor lo cierra. Arreglarlo en la RPC misma implica re-emitir su cuerpo: se decidió no tocarla a seis días del torneo.
2. **La migración no está aplicada** en la hosteada y el motor está apagado: hoy producción sigue por el camino previo.
3. **Rate limit por dispositivo:** no existe; hay límite por cuenta.
4. **RPO/RTO de la hosteada:** sin verificar (§9).
5. **Offline autoritativo con fencing:** sólo diseñado (§10).
6. **`check_ins` DELETE** sigue concedido a `service_role` (limpieza de tests); un borrado directo no lo frena una constraint.

## 13. Cableado y rollback

Cableado (hecho):

| Punto | Clave |
|---|---|
| `POST /checkin/:qrToken` (panel, en vivo y cola offline) | header `Idempotency-Key`; con PT1 viaja también la generación verificada |
| `POST /registrations/:id/checkin` | header `Idempotency-Key` |
| `POST /checkin/station/sync` | header, o el `clientId` de la cola del puesto (ya viajaba), con dispositivo `station:<deviceId>` |
| `POST /checkin/station` (en vivo) | header `Idempotency-Key` si viene |
| `GET /checkin/operations/:key?eventSlug=&deviceId=` | consulta de una operación propia, dentro del alcance |
| `errorHandler` | propaga `accreditation` (veredicto público) |
| Cola offline del panel (`offlineCheckinSync.js`) | manda su `localId` como clave en cada reenvío (`ticketApi.checkInTicket`, `checkInTicketById`, `athleteApi.checkInRegistration`) |

Un replay no vuelve a la telemetría. Un veredicto técnico o un conflicto de clave tampoco: no dicen nada de la credencial.

Pendiente:
- **Aplicar la migración** en la hosteada y poner `ACCREDITATION_ENGINE=on` en Vercel. Las dos cosas requieren OK.
- **Escaneo en vivo del puesto** (`scanSecurityStation`): manda `Idempotency-Key` y la reusa en el reescaneo de un código en duda (guardada en `sessionStorage`, `rememberStationPending`). Su sync ya es idempotente.
- **`POST /checkin/by-ticket/:ticketId`** (lista v2): el cliente ya manda la clave, pero la ruta no está en `tickets.js` todavía. Cuando se agregue, tiene que pasar por `accreditWithEngine` (el motor necesita el `qr_token`: `findQrTokenByTicketId`).
- **Job de retención** (`staff_purge_checkin_operations`).

Rollback, de menos a más:
1. Sacar `ACCREDITATION_ENGINE=on` en Vercel: vuelve al camino previo; la tabla queda sin uso.
2. Restituir la escritura directa (sólo si algo externo la necesitara): `grant insert, update on public.check_ins to service_role;`.
3. Quitar el motor: `drop function public.staff_accredit(...)`, `staff_get_checkin_operation`, `staff_purge_checkin_operations`; `drop table public.checkin_operations`.

Ningún paso toca entradas, compras ni ingresos existentes.
