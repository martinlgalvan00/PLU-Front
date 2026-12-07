# Credenciales firmadas de entradas (QR "PT1")

Fase 02 del endurecimiento de acreditación (06/12/2026). Estado: código en
`integrar/seguridad-eventos`, **sin desplegar, sin claves cargadas y con la
migración `20280101100000` sin aplicar en la hosteada**. Nada de esto cambia
el QR de nadie hasta que se configure `PLU_TICKET_SIGNING_KEYS` con
`"issue": true`.

Objetivo honesto: una entrada **se puede copiar** (es una imagen). Lo que la
firma garantiza es que una copia no permite **falsificar su contenido** ni
**inventar entradas**, y el uso único de la base garantiza que una copia no da
**un segundo ingreso**.

---

## 1. Qué cambia y qué no

| | QR viejo (legacy) | QR firmado (PT1) |
|---|---|---|
| Contenido | `https://…/?credencial=<qr_token uuid v4>&evento=…&tipo=ticket` | `PT1:<base32>` (185 caracteres) |
| Autenticidad | existe en `tickets.qr_token` (online) o en la lista (offline) | firma Ed25519 verificable sin red |
| Identifica | el `qr_token` (credencial al portador) | `tickets.id` + `event_id` + generación |
| Habilitación | `staff_check_in_ticket` | **la misma** |
| Consumo (uso único) | índice único `check_ins(ticket_id, access_window_key)` + lock | **el mismo** |
| ¿Sigue valiendo? | **Sí, sin cambios** | — |

Ninguna entrada existente se invalida, reemplaza ni regenera. El QR firmado se
emite **a demanda y de forma determinista** al mostrar la entrada en "Mis
entradas" (misma entrada y misma clave → mismo QR); el mail y el pase recién
pagado siguen con el QR viejo. Los dos resuelven a la misma fila: mostrar uno y
después el otro choca contra el mismo ingreso.

## 2. Modelo de amenazas

Activos: el derecho de ingreso, la clave privada de emisión, la lista offline
y los datos personales de asistentes.

| # | Amenaza | Antes | Con PT1 | Control |
|---|---|---|---|---|
| A1 | Fabricar una entrada que no se vendió | Imposible online (no está en la base); offline imposible si el puesto tiene la lista | Igual, más: un QR con firma inválida se rechaza **sin tocar la base** | Ed25519, clave privada sólo en el servidor |
| A2 | Alterar una entrada real (otro evento, otro día, otra categoría) | El QR viejo no lleva datos: no aplica | Cualquier bit cambiado invalida la firma | Firma sobre contexto + cuerpo; tests de manipulación por campo |
| A3 | Captura de pantalla reenviada | Uso único por jornada | **Igual**: la firma no evita la copia | Índice único en Postgres; reemisión (`credential_generation`) revoca la captura |
| A4 | Downgrade: quitar la firma y presentar el id como QR viejo | — | El QR firmado no contiene el `qr_token`; un `PT<n>:` siempre va al verificador y nunca cae a legacy | `looksLikeSignedTicketCredential` antes que cualquier otro lector |
| A5 | Teléfono de puerta robado o cuenta de puerta comprometida | La lista ya no trae `qrToken` ni `gateCode`: viajan huellas con sal del evento (`server/lib/doorPrivacy.js`) | El dispositivo sólo tiene **claves públicas**: no puede emitir una credencial aceptada | El registro rechaza JWK con `d`; test explícito |
| A6 | Lista offline manipulada **en tránsito** o vieja (rollback) | Se usaba tal cual | Firma + huella del cuerpo + `sequence` monotónica que no baja aunque haya rechazos (fase 04) | `verifyCheckinManifest`, `acceptStationManifest` |
| A6b | Lista o claves editadas **en el teléfono** (IndexedDB) después de verificarlas | — | **No mitigado en el dispositivo**: la firma se verifica al bajar la lista, no en cada escaneo. Quien tiene el teléfono ya puede dejar pasar a cualquiera; el servidor rechaza lo inválido al sincronizar | Sync con `staff_check_in_ticket` / motor |
| A7 | Claves de producción cargadas en un preview | — | Un preview no firma con claves `production`; una clave `development` no verifica en producción | `environment` atado al runtime |
| A8 | Filtración de la clave privada | — | Revocar el `kid` → todo lo firmado con ella se rechaza con motivo propio; rotar | Keyring con `status: revoked` |
| A9 | Confusión de algoritmo / `alg=none` / claims duplicados | — | No hay `alg` en el QR ni JSON que parsear: formato binario de largo exacto | Sólo Ed25519 en el registro; base32 estricto (una sola escritura válida) |
| A10 | Usar una credencial de otro propósito (sesión, certificado) como entrada | — | Claves separadas (`PLU_TICKET_SIGNING_KEYS` ≠ `PLU_SIGNING_KEYS` ≠ `AUTH_SECRET`) y contexto de dominio en la firma | `PLU/ticket-credential/v1\0`, `PLU/checkin-manifest/v1\0` |
| A11 | La base comprometida autoriza una clave nueva | — | Imposible: las claves viven en el entorno del servidor; la base sólo puede **revocar** (generación, estado), nunca autorizar | Diseño |

Fuera de alcance: quién es el portador (lo coteja el operador: nombre, últimos 4
del DNI, foto del competidor), y un servidor comprometido (con la clave en
memoria puede firmar; ver §9).

## 3. Algoritmo: Ed25519

| Criterio | Ed25519 | ECDSA P-256 | JWS (EdDSA/ES256) | COSE_Sign1 |
|---|---|---|---|---|
| Stack | `node:crypto` y WebCrypto, sin dependencias; ya lo usan los documentos oficiales | igual | necesita `jose` o similar | necesita CBOR + COSE |
| Firma | 64 B | 64 B (raw) | +~60 B de encabezado base64url | +~10 B |
| Nonce | determinista (sin riesgo de reutilizar k) | requiere RNG por firma | según alg | según alg |
| Maleabilidad | no | sí (s ↔ n−s) | según alg | según alg |
| Navegador | Chrome/Edge ≥ 137, Safari ≥ 17, Firefox ≥ 129 | universal | — | — |
| Agilidad de algoritmo en el token | no la necesitamos | — | `alg` en el header: superficie RFC 8725 | `alg` en el header |

Se elige **Ed25519 sobre un formato binario propio mínimo**, no JWS ni COSE.
El formato se reduce a serializar 6 campos de largo fijo. No hay criptografía
propia: firma y verificación son de `node:crypto` y WebCrypto. JWS duplicaría el
QR y obligaría a defenderse del campo `alg`. COSE agrega CBOR y una dependencia
para ahorrar unos 10 bytes. Dentro del formato, el algoritmo es implícito por
versión: `PT1` significa Ed25519, y la única forma de cambiarlo es otra versión
(`PT2`) con su propio parser.

Compatibilidad: un dispositivo sin Ed25519 en WebCrypto (Android 7, iOS ≤ 16)
**no puede verificar sin señal**, aunque online funciona igual, porque verifica
el servidor. El runbook del operativo exige un navegador actualizado en los
puestos.

## 4. Formato

```
PT1:<base32 RFC 4648, mayúsculas, sin relleno>

cuerpo (big endian, largo exacto):
  versión=1 (1) · tipo=1 entrada (1) · largo kid (1) · kid ASCII [a-z0-9-]{1,8}
  ticketId (16) · eventId (16) · generación (1) · notBefore (4) · expiresAt (4)
firma (64) = Ed25519( "PLU/ticket-credential/v1\0" || cuerpo )
```

- **Tamaño:** 113 bytes, 185 caracteres. El texto completo entra en el modo
  alfanumérico del QR (`qr-code-styling` y `qrcode` lo eligen solos). Con
  corrección H y el isotipo queda en **versión 11 (61×61)**, contra la versión
  10 (57×57) del QR viejo con URL.
- **Sin datos personales:** ni nombre, DNI, email, montos, permisos ni el
  `qr_token`.
- **Vigencia:** `notBefore` = alta de la entrada. `expiresAt` = el fin más
  tardío conocido (evento o `valid_until`) + 30 días. Es un techo
  criptográfico, no la regla del día (la regla la decide
  `staff_check_in_ticket`). Es ancho a propósito: un QR impreso no deja de valer
  porque el evento se corra unos días.
- **Determinista:** el mismo cuerpo da la misma firma. No se guarda ninguna
  firma en la base.
- **Parser estricto:** largo exacto, base32 canónico (bits de relleno en cero),
  versión y tipo explícitos, `expiresAt > notBefore` y tope de 256 caracteres
  antes de decodificar.

## 5. Componentes

| Componente del pedido | Implementación |
|---|---|
| TicketPayloadSerializer / VersionResolver | `shared/ticketCredential.js` (`serializeTicketClaims`, `parseTicketCredential`, prefijo `PT<n>:`) |
| TicketCredentialVerifier / VerificationKeyRegistry | `shared/ticketCredentialVerifier.js`: **una sola** implementación para servidor y puesto (WebCrypto) |
| TicketSignatureProvider / KeyRotationService | `server/modules/ticketCredentials/ticketSigningKeys.js` + `scripts/keys/generateTicketSigningKey.mjs` |
| TicketCredentialIssuer / OfflineManifestService | `server/modules/ticketCredentials/ticketCredentialService.js` (`issueTicketCredential`, `signCheckinManifest`) |
| LegacyTicketCompatibilityService | `createSignedTicketResolver`: PT1 → `qr_token` y después el camino de siempre |
| RevocationService | claves: `status: revoked` en el keyring. Credenciales: `tickets.credential_generation` + `staff_reissue_ticket_credential`. Entradas: `status` (cancelada) |
| Offline | `src/services/signedTicketOffline.js` (`acceptSignedManifest`, `evaluateSignedTicketOffline`) |
| Rutas | `GET /api/ticket-credentials/keys`, `POST /api/ticket-credentials/tickets/:id/reissue`; enganches en `/checkin/:qrToken`, `/checkin/preview`, `/checkin/station` y en la allowlist (`manifestSignature`) |

## 6. Pipeline de validación

| Paso | Dónde | Rechazo |
|---|---|---|
| 1 tamaño | `parseTicketCredential` | `too_long` |
| 2 formato | idem | `malformed` |
| 3 versión | prefijo + byte 0 | `unsupported_version` |
| 4 tipo | byte 1 | `unsupported_type` |
| 5 clave autorizada | `registry.select(kid)` | `unknown_key`, `key_revoked`, `key_expired` |
| 6 algoritmo | implícito: el registro sólo admite JWK OKP/Ed25519 públicas | (en la construcción del registro) |
| 7 firma | `crypto.subtle.verify('Ed25519', …)` sobre contexto + cuerpo | `bad_signature` |
| 8 emisor | issuer y entorno de la clave | `wrong_issuer`, `wrong_environment` |
| 9 evento | `expectedEventId` (offline) / fila de la base (online) | `wrong_event` |
| 10 vigencia | `notBefore`/`expiresAt` ± 5 min de reloj | `not_yet_valid`, `expired` |
| 11 revocación | generación firmada = `tickets.credential_generation` (online) o la del manifiesto (offline) | `superseded` (409) |
| 12 resolución | `findTicketForSignedCredential(ticketId)` → `qr_token` | 404 |
| 13 habilitación | `staff_check_in_ticket` (pago, día, zona) | PLU05/14/15/16 |
| 14 acreditación | la misma RPC, con el lock del juego y el índice único | PLU06 |

Los claims sólo salen del verificador **después** de la firma: un llamador no
puede usar datos no verificados por accidente. Un JWT de sesión o un token de
documento (`v1.<kid>.…`) no empieza con `PT<n>:` y tampoco verificaría por el
contexto de dominio.

## 7. Claves: ciclo de vida

- **Dónde viven:** la privada vive **sólo** en `PLU_TICKET_SIGNING_KEYS` del
  entorno de Vercel que corresponda: Production, Preview y Development, cada uno
  con **claves distintas**. Vercel cifra las variables en reposo y sólo las ven
  los administradores del proyecto. No va al frontend, al repo, a la base, a los
  logs, a los Service Workers ni a los dispositivos. Se evaluó KMS/HSM: Vercel
  no ofrece firma en KMS sin pasar a AWS/GCP, y para el volumen de PLU (miles de
  entradas por evento) una clave en el secreto del runtime, con rotación y
  revocación, es proporcional. Si se mudara a un KMS, sólo cambia
  `ticketSigningKeys.sign`.
- **Estados:** `active` (firma y verifica; una sola), `retired` (sólo verifica,
  **sin** la privada en el JSON) y `revoked` (todo lo firmado con ella se
  rechaza). `verifyUntil` opcional retira una clave por fecha.
- **Fail-closed:** si el JSON es inválido, el entorno no coincide, hay una
  privada en una clave no activa, la activa no tiene privada o la clave no es
  Ed25519, no se firma ni se verifica. Sin la variable, fuera de desarrollo
  local, no hay clave efímera.
- **Distribución de las públicas:** `GET /api/ticket-credentials/keys`, con
  sesión de puerta (`admin.checkin.execute`, incluida la cuenta de Seguridad) y
  sobre HTTPS. El QR nunca elige de dónde bajar una clave: el `kid` sólo
  selecciona dentro del registro ya descargado. El puesto la guarda junto a la
  lista para operar sin señal. Las públicas no son secretas.

### Puesta en marcha (dos pasos)

1. `node scripts/keys/generateTicketSigningKey.mjs --env production --kid t2612 --out <fuera del repo>`
   (sin `--issue`). Cargar en Production. Desplegar. Ahora el servidor y los
   puestos **verifican**, pero nadie recibe un QR firmado.
2. Con todos los puestos actualizados, regenerar con `--issue` (o editar
   `"issue": true`) y redesplegar. Desde ahí "Mis entradas" muestra el QR firmado.

### Rotación

`generateTicketSigningKey.mjs --kid t2706 --previous actual.json --issue`. La
clave anterior pasa a `retired` con sólo su pública. Lo emitido sigue entrando y
lo nuevo sale con la nueva. Al ser determinista, "Mis entradas" muestra el QR con
el `kid` nuevo, y el impreso viejo sigue valiendo hasta su `expiresAt`. Una
retirada se puede quitar del JSON cuando venció la última credencial que firmó
(`expiresAt` ≤ fin del último evento + 30 días).

### Revocación

| Qué | Cómo | Efecto |
|---|---|---|
| Clave comprometida | `status: "revoked"` (y rotar) | Todo QR firmado con ella → "clave revocada"; la puerta busca por DNI/código |
| Una captura filtrada | `POST /api/ticket-credentials/tickets/:id/reissue` (`admin.events.write`) | Sube la generación (los PT1 anteriores → `superseded`) y por defecto rota el `qr_token` viejo; auditado en `domain_audit_logs` sin tokens |
| Entrada cancelada | lo de siempre (`status = cancelada`) | La firma sigue válida, la habilitación no |

## 8. Offline

El puesto guarda **el registro de claves** y **la lista firmada**.

- **La lista:** `sendCheckinAllowlist` agrega `manifestSignature = { header, kid,
  alg, signature }`, sin tocar los campos de la lista. El header firma emisor,
  entorno, evento, `revision`, `sequence` (ms del servidor), `issuedAt`,
  `expiresAt` (48 h) y `bodyDigest` (SHA-256 del cuerpo canónico). Antes de
  reemplazar la lista guardada, `acceptSignedManifest` verifica la firma, el
  emisor, el evento, el cuerpo, que no esté vencida y que no sea más vieja que la
  última aceptada (**rollback**). Hay una sola excepción: la misma `revision`,
  que es el mismo contenido servido por una instancia con el reloj apenas
  atrasado.
- **Ante un QR firmado:** `evaluateSignedTicketOffline` separa lo que se sabe:

| Campo | Significado |
|---|---|
| `signatureValid` | lo emitió PLU y no se alteró |
| `statusKnown` + `statusAsOf` | figura en la lista, con el estado de la última sincronización |
| `eligible` | según ese estado: pagada, vigente hoy, no reemplazada, sin ingreso |
| `identityChecked` | siempre `false`: el titular lo coteja el operador |
| `localAdmission` | lo marca la cola al encolar |
| `globalConfirmed` | siempre `false` sin señal: sólo la base lo confirma al sincronizar |

  Una firma válida de una entrada que **no está en la lista** da
  `signed_unknown`: es auténtica pero vendida o reemitida después de la última
  sincronización. **No se admite**, va a revisión. La firma sola nunca abre la
  puerta.

**Integración en el puesto de Seguridad** (`src/services/stationSignedOffline.js`):

1. **Con señal**, al bajar una lista nueva (no en un 304), `loadStationAllowlist`
   baja `/api/ticket-credentials/keys` y verifica `manifestSignature` con
   `acceptSignedManifest`. Si verifica, guarda en el teléfono (IndexedDB
   `plu-signed-offline`) las claves públicas y `{ sequence, revision, statusAsOf,
   expiresAt }`. Si la lista viene sin firma, no verifica o es un retroceso, ese
   estado se **borra**: la lista se sigue guardando para los QR de siempre, pero
   un PT1 sin señal se deriva hasta la próxima lista verificada. Sin red para
   `/keys` se reusan las claves guardadas; un 503 (sin verificación configurada)
   las borra.
2. **Sin señal**, `scanStationOffline` manda todo lo que empieza con `PT<n>:` a
   `judgeSignedTicketOffline` y **nunca** a la búsqueda por texto. Cruza por el
   `ticketId` firmado contra las filas de la lista guardada (las mismas que llevan
   las marcas de ingreso local):

| Estado del verificador | Lo que muestra el puesto |
|---|---|
| `invalid` (firma, clave revocada/vencida/ajena, formato) o `superseded` | `offline_credential_invalid`: "Credencial no válida o reemplazada. No pasa: derivá a la mesa." |
| `signed_unknown`, o el teléfono sin manifiesto verificado vigente | `offline_not_found`: derivar a la mesa |
| `eligible`, `already_in`, `not_eligible` | el mismo veredicto que cualquier entrada (`buildOfflineScanResult`: zona, jornada, ingreso local) |

   El evento lo ata el manifiesto: la lista firmada es la de **este** evento, así
   que un PT1 de otro evento no figura y se deriva.
3. **Cola:** un PT1 habilitado se encola con `signedCredential`, `ticketId` y
   `qrHash` (sin `qrToken`, que la lista v2 no trae). La huella es la misma clave
   local que la del QR viejo de esa entrada: escanear el QR viejo y el PT1 de la
   misma entrada en el mismo teléfono da "ya usada".
4. **Sincronización:** `/checkin/station/sync` acepta `signedCredential` cuando no
   hay `qrToken`. El servidor lo verifica completo (firma, clave, generación,
   evento) con `createSignedTicketResolver` y recién ahí acredita con las mismas
   RPC. Inválido → 400, reemitida después de encolar → 409: la cola lo cierra
   como rechazado.

El escáner del panel (`useCheckInWorkspace`) no evalúa PT1 sin señal: ahí un PT1
sin señal sigue sin encontrarse en la lista y se rechaza (falla cerrado).

## 9. Compatibilidad legacy y entropía

| Identificador legacy | Generación | Entropía | ¿Se puede distribuir su huella? |
|---|---|---|---|
| `tickets.qr_token` | `gen_random_uuid()` (CSPRNG) | 122 bits | **Sí**: SHA-256 con sal no es enumerable |
| `athletes.credential_token` | uuid v4 | 122 bits | Sí (ya viaja así, `shared/doorPrivacy.js`) |
| `tickets.gate_code` (XXX-XXX) | `random()` de Postgres (**no criptográfico**), 31⁶ | ≈ 29,7 bits | **No**: con la sal en la misma lista se enumera en minutos |
| número de socio | correlativo | ~0 | No (ya tiene freno aparte) |

Decisiones:
- **No hay "manifiesto de legacy firmado"** que convierta los QR viejos en
  credenciales firmadas: firmar una lista no vuelve verificable cada QR viejo
  por sí mismo. La lista firmada (§8) protege **la lista**: su integridad y que
  no se vuelva atrás.
- **Coexistencia:**
  - Legacy: sigue igual.
  - Nueva: PT1.
  - Migrada: es la misma entrada mostrada como PT1, con el mismo `qr_token` y
    el mismo ingreso.
  - Revocada: generación vieja o clave revocada.
  - Reemitida: generación + 1 y `qr_token` rotado.
- **Doble ingreso por migración:** imposible, porque las dos representaciones
  terminan en `staff_check_in_ticket(qr_token)` con el mismo lock y el mismo
  índice único (test `api.ticketSignedCredential`, "termina en el mismo
  qr_token").

## 10. Rendimiento (medido 06/12/2026)

`node scripts/bench/ticketCredentialBench.mjs --browser`, en la PC de
desarrollo (Node 24.20, Windows 11). **No se midió en teléfonos reales.** La fila
"CPU ×4" de Chromium es una aproximación de gama media.

| Operación | p50 | p95 | p99 |
|---|---|---|---|
| Emisión (serializar + firmar, node:crypto) | 0,032 ms | 0,043 ms | 0,078 ms |
| Deserialización | 0,006 ms | 0,007 ms | 0,016 ms |
| Verificación node:crypto | 0,079 ms | 0,094 ms | 0,125 ms |
| Verificación WebCrypto (Node, clave cacheada) | 0,100 ms | 0,123 ms | 0,160 ms |
| Pipeline completo `verifyTicketCredential` | 0,134 ms | 0,181 ms | 0,252 ms |
| Chromium 149 headless, verificación | ≤ 0,1 ms | 0,1 ms | 0,2 ms |
| Chromium 149, **CPU ×4** | 0,2 ms | 0,4 ms | 0,5 ms |
| Decodificar QR (jsQR) legacy, 260 px | 4,5–5,7 ms | 5,5–6,4 ms | 6,8–7,1 ms |
| Decodificar QR (jsQR) PT1, 276 px | 4,9–5,0 ms | 5,7–5,9 ms | 6,8–6,9 ms |

El navegador redondea `performance.now` a 0,1 ms: esos números son una cota. El
objetivo de p95 < 30 ms en la verificación criptográfica local se cumple con más
de 50× de margen en la aproximación ×4. La decodificación del QR cuesta lo mismo
con el formato nuevo. `importKey` corre una sola vez por clave (0,3–0,5 ms) y el
registro cachea la `CryptoKey`. La firma del manifiesto es un SHA-256 del cuerpo
por descarga, y no corre en las respuestas 304. Falta medir en un teléfono
Android de gama baja real antes de activar la emisión.

## 11. Pruebas

| Archivo | Cubre |
|---|---|
| `tests/ticketCredential.test.js` | base32 (vectores RFC 4648, estricto); formato; manipulación de TicketId, EventId, generación, vigencia y firma; transplante de kid; clave incorrecta, desconocida, revocada y vencida; emisor/entorno; evento ajeno; no vigente/vencida con tolerancia; `alg` none/HS256/P-256/oct (confusión); **dispositivo con sólo públicas no puede emitir**; contexto de dominio; **vectores oficiales RFC 8032 §7.1** por WebCrypto; **fuzz** de 20.000 entradas; lectores de escaneo (PT1 nunca se reinterpreta) |
| `tests/ticketCredentialService.test.js` | entornos; fail-closed del keyring; emisión determinista; `issue:false`; nada privado en lo publicable; anti-downgrade sin leer la base; generación reemplazada; evento de la base; **rotación y revocación**; manifiesto: alterado, agregado, otro evento, vencido, sin firma, **rollback**, clave ajena; offline: elegible / desconocida / cancelada / fuera de día / ya ingresó / reemplazada / firma rota |
| `tests/stationSignedOffline.test.js` | puesto sin señal con claves reales: vigente → cola con PT1 sin token; firma alterada / otra clave / reemplazada → no válida (sin búsqueda por texto); posterior a la lista → derivar; cancelada / ya usada → veredicto común; lista sin firma, retroceso o vencida (48 h) → derivar; claves guardadas sin red, borradas con 503; la sync manda el PT1 sólo sin token |
| `tests/api.stationSignedSync.test.js` | `/checkin/station/sync` con PT1: acredita la entrada firmada; alterada u otro evento → 400; reemitida → 409; sin credencial o texto que no es PT1 → 400 |
| `tests/api.ticketSignedCredential.test.js` | HTTP de punta a punta: PT1 y legacy de la misma entrada → mismo `qr_token` en el check-in; firma alterada → 400 sin tocar la base; preview; reemitida → 409; sin claves → 503; lista firmada verificable con `/keys` y alterada rechazada; sin claves la lista sale como antes |

Resultados al cierre: ver la respuesta de la sesión del 06/12 (también en el
commit).

## 12. Riesgos residuales

1. **Servidor comprometido = puede firmar.** La clave está en memoria del
   runtime. Se mitiga con rotación, revocación y la separación por entorno, no
   con un HSM.
2. **La captura reenviada sigue siendo el ataque principal.** La firma no lo
   cambia. Lo frenan el uso único, el cotejo de identidad y la reemisión.
3. **Offline sin lista actualizada:** un PT1 vendido después de la última
   sincronización queda a revisión. Dos puestos offline sin particionar pueden
   admitir la misma entrada una vez cada uno, igual que con el QR viejo. Lo
   detecta la sincronización con PLU06.
4. **Offline del escáner del panel sin PT1** (§8): el puesto de Seguridad ya lo
   evalúa; el escáner del panel no. Medir en un teléfono real antes de activar
   la emisión.
5. **Resuelto (privacy v2):** la lista offline ya no trae `qrToken` ni
   `gateCode`; viajan huellas con sal del evento (`server/lib/doorPrivacy.js`).
   Consecuencia operativa: **sin señal el código dictado no se valida**, solo el
   QR (runbook §2 y §3). Sigue pendiente generar el `gate_code` con
   `gen_random_bytes` (~29,7 bits de un PRNG no criptográfico).
6. **Navegadores viejos** no verifican offline (§3).
7. **QR más denso** (v11 contra v10). Hay que probarlo impreso a tamaño chico
   antes de pasar a papel.
8. **Reloj del puesto:** la vigencia tolera ±5 min. `doorClock` ya corrige el
   offset contra el servidor.
9. **Organizadores (cuentas por evento)** no pueden bajar `/keys`: la ruta nace
   cerrada (deny-by-default). Si operan puestos offline, hay que habilitarla en
   el contrato de alcance.
