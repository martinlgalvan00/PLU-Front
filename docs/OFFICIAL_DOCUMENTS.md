# Documentos oficiales verificables

Certificados, constancias y listados de contingencia que PLU emite con número,
versión, firma criptográfica y código de verificación. Cubre §14-§18 del pedido
de acreditación; la puerta, el modo offline y el Command Center están en
[`ACCREDITATION_SECURITY.md`](./ACCREDITATION_SECURITY.md).

| Qué | Dónde |
|---|---|
| Firma Ed25519, claves y rotación | `server/lib/documentSigning.js` |
| Reglas (elegibilidad, snapshot, vistas, códigos) | `server/modules/documents/officialDocuments.js` |
| Persistencia (Supabase) | `server/modules/documents/supabaseOfficialDocumentRepository.js` |
| API | `server/routes/documents.js` → `/api/documents` |
| Tabla, trigger y RPC | `supabase/migrations/20271230100000_official_documents.sql` |
| Hoja del documento (pantalla e impresión A4) | `src/components/documents/OfficialDocumentSheet.jsx` |
| Cuenta del atleta | `src/pages/profile/OfficialDocumentsPanel.jsx` (en Historial) |
| Constancia de afiliación | `src/pages/profile/MembershipCertificateRequest.jsx` |
| Verificación pública | `src/pages/VerifyDocumentPage.jsx` → `/verificar/:code` |
| Panel del evento (lista y revocación) | `src/components/admin/AdminEventDocuments.jsx` |
| Listado de contingencia A4 | `src/services/securityPdfExport.js`, `src/components/admin/SecurityPdfButton.jsx` |

---

## 1. Qué es y qué no es

- **Un certificado acredita un hecho a la fecha de emisión.** No es una
  entrada y no autoriza el ingreso: la puerta valida el estado vigente con la
  credencial QR. Esto lo dice la hoja impresa y la página de verificación.
- **La firma es criptográfica, no legal.** Ed25519 prueba que lo emitió quien
  tiene la clave privada de PLU y que el contenido no se alteró. No es una
  firma digital en los términos de la Ley 25.506 (no hay certificador
  licenciado). Los textos dicen "firma criptográfica" a propósito.
- **Los elementos visuales no son autenticidad.** Guilloché (roseta derivada
  del código), microtexto, marca de agua y sello dificultan una copia burda y
  ayudan a reconocer el papel; cualquiera puede imitarlos. Lo único que
  autentica es el código consultado en `/verificar`.
- **La verificación responde el estado actual**, no solo la firma: un
  documento bien firmado puede estar revocado, reemplazado o describir algo que
  ya cambió.

## 2. Tipos y elegibilidad

| `kind` | Quién lo pide | Condición (la decide el servidor) |
|---|---|---|
| `registration_certificate` | Atleta | Inscripción `confirmada` |
| `accreditation_certificate` | Atleta | Confirmada + al menos un ingreso registrado en la puerta |
| `participation_certificate` | Atleta | Lo anterior + el evento terminó (`ends_at` pasado) |
| `membership_certificate` | Atleta | Afiliación vigente |
| `contingency_list` | Staff | Se registra al imprimir el listado A4 |

Motivos de rechazo que ve el atleta: `not_confirmed`, `not_accredited`,
`event_not_ended`. Las reglas viven en `eventDocumentEligibility()`.

**Una emisión activa por sujeto.** El sujeto es `registration:<id>:<kind>`,
`membership:<id>` o `list:<eventId>:<partición>`. Pedir de nuevo el mismo
documento devuelve el ya emitido (no se duplica). Si los datos cambiaron, se
emite la versión siguiente y la anterior queda `superseded`.

## 3. Formato

**Número:** serie global de 6 dígitos (`N.º 000042`), más versión (`v1`).

**Código de verificación:** 80 bits aleatorios en base32 Crockford, 16
caracteres, impreso como `K7QM-4XRT-9BVN-2HCW` y debajo del QR. Se acepta con o
sin guiones, y `I/L→1`, `O→0`. No deriva de ningún dato del titular.

**Token firmado:**
`v1.<kid>.<base64url(JSON canónico)>.<base64url(firma)>`, con payload
`{typ:'plu.official_document', id, code, kind, ver, sub, evt, iat, data}`. La
firma cubre la versión y el `kid`. Se guarda en la fila (`signed_token`), y al
verificar se compara además con el snapshot guardado (`content_mismatch` si
difieren).

**Qué se imprime del titular:** nombre completo y los últimos 3 dígitos del
documento ("Documento terminado en 222"). Nunca el DNI completo.

## 4. Verificación pública

`GET /api/documents/verify/:code` (sin sesión) y la pantalla `/verificar/:code`
a la que lleva el QR.

| Estado | Significado |
|---|---|
| `valid` | Firma válida, vigente y el hecho sigue siendo cierto |
| `subject_changed` | Firma válida pero la inscripción/afiliación cambió desde la emisión |
| `expired` | Constancia de afiliación cuya vigencia terminó |
| `superseded` | Hay una versión más nueva |
| `revoked` | PLU la revocó (fecha y motivo visibles) |
| `signature_invalid` | La firma no verifica o el contenido no coincide: tratar como falso |
| `not_found` | El código no existe |

**Privacidad:** muestra el nombre y las iniciales ("Martina G. P."), el evento,
división y categoría. Sin DNI, sin email, sin ids internos. La URL solo lleva
el código.

**Anti-enumeración:** el espacio de códigos es de 2^80; además
`documentVerifyLimiter` (60 consultas cada 10 minutos por IP) y `no-store`.
`GET /api/documents/keys` publica las claves públicas para verificar fuera de
línea.

## 5. Claves: generación, carga y rotación

Sin `PLU_SIGNING_KEYS`, producción firma con una clave Ed25519 derivada de
`AUTH_SECRET` (`kid` = `auth-<huella>`). Es estable entre deploys, pero si
`AUTH_SECRET` rota, lo firmado antes deja de verificar. Para rotar sin perder
la verificación de lo emitido, usar `PLU_SIGNING_KEYS`.

Variable de entorno `PLU_SIGNING_KEYS` (JSON en una línea):

```json
{ "activeKid": "2026-12",
  "keys": { "2026-12": { "privatePem": "-----BEGIN PRIVATE KEY-----\n..." },
            "2026-06": { "publicPem":  "-----BEGIN PUBLIC KEY-----\n..." } } }
```

Generar una clave nueva (local, nunca en un servicio externo):

```bash
node -e "const {generateKeyPairSync}=require('node:crypto');const {privateKey}=generateKeyPairSync('ed25519');console.log(JSON.stringify({activeKid:'2026-12',keys:{'2026-12':{privatePem:privateKey.export({type:'pkcs8',format:'pem'})}}}))"
```

- **Rotar:** agregar la clave nueva como `activeKid` y dejar la anterior solo
  con `publicPem`. Lo emitido sigue verificando; nada nuevo se firma con la
  vieja.
- **Clave comprometida:** sacarla del JSON. Todo lo firmado con ella pasa a
  `signature_invalid`, y hay que reemitir. Es irreversible para esos
  documentos: decidirlo con el usuario.
- **Sin claves:** fuera de producción se usa una clave efímera del proceso
  (lo firmado deja de verificar al reiniciar). En producción
  (`NODE_ENV=production` o `VERCEL_ENV=production`) la emisión responde
  `503 SIGNING_UNAVAILABLE`. Vercel corre los previews con
  `NODE_ENV=production`: también necesitan la variable para emitir.
- La clave privada no se loguea ni se devuelve en ninguna respuesta.

## 6. Base de datos

`public.official_documents`, append-only:

- Trigger `plu_private.official_documents_append_only`: sin `DELETE`; las
  columnas son inmutables salvo la revocación (una sola vez) y
  `superseded_by`. Las FK solo pueden pasar a `null` (si se borra el evento o la
  inscripción, el documento queda con su snapshot).
- Índice único parcial: un documento activo por `(kind, subject_key)`.
- RPC `public.staff_issue_official_document(p_doc, p_mode)` con advisory lock:
  devuelve `{reused, document}` y falla con hint `PLU_DOC_CONFLICT` si la
  versión no es la activa + 1 (dos emisiones simultáneas → una gana, la otra
  recibe 409 y reintenta).
- RLS activo, sin permisos para `anon`/`authenticated`: solo el backend con
  `service_role`.

Si la tabla no existe (migración sin aplicar), la API responde
`503 DOCUMENTS_UNAVAILABLE` y la UI cae a la constancia anterior (afiliación) o
muestra "no disponible" (panel).

## 7. Listado de contingencia A4

Lo que se imprime para seguir operando la puerta sin sistema.

- **Partición por iniciales** (A-Z, desde/hasta): un listado por puesto.
- **Referencia:** `LST-<SLUG>-<PARTE>-v<k>` si se registró en el servidor
  antes de imprimir; `LOCAL-<SLUG>-<PARTE>-<yyyymmddHHMM>` (hora de Buenos
  Aires) si no había señal. El LOCAL sale igual, con aviso en el pie.
- **Huella:** SHA-256 de las filas impresas, guardada en el snapshot. Permite
  saber qué versión del padrón tenía cada puesto.
- **Versiones:** imprimir de nuevo la misma partición reemplaza la anterior
  (`superseded`). En la puerta vale el de versión más alta.
- **Fila:** casilla, N.º, nombre, referencia (código de entrada o `INS-` + 8
  hex de la inscripción), últimos 4 del documento, tipo, categoría, día,
  estado, hora, iniciales del operador y observaciones.
- **Nunca se imprime:** el token del QR, el código para dictar en la puerta ni
  el DNI completo.
- Página final de **incidentes** en blanco (tipo, detalle, supervisor) para
  completar a mano. La carga posterior de la planilla la hace
  `POST /api/tickets/checkin/paper` (ver `ACCREDITATION_SECURITY.md` §7.1).

## 8. Permisos

| Ruta | Permiso |
|---|---|
| `GET /verify/:code`, `GET /keys` | Público |
| `GET/POST /me` | Sesión de atleta (solo sus documentos) |
| `GET /admin/events/:slug` | `admin.registrations.read` |
| `POST /admin/:id/revoke` | `admin.registrations.write` (motivo obligatorio, 3-500 caracteres) |
| `POST /admin/events/:slug/contingency-lists` | `admin.registrations.read` o `admin.checkin.execute` |

`requirePermission` deja afuera por defecto a los organizadores por evento y al
rol `seguridad_plu_arg`. El botón de revocar se ve en el panel, pero sin
permiso el servidor devuelve 403 y la UI muestra ese mensaje.

Auditoría en `domain_audit_logs` (`entity_type = 'official_document'`):
`official_document.issued`, `official_document.revoked`,
`official_document.contingency_list_issued`.

## 9. Despliegue

Orden obligatorio:

1. Cargar `PLU_SIGNING_KEYS` en el entorno (producción y previews).
2. Aplicar `20271230100000_official_documents.sql` en la base hosteada
   (**aplicada el 06/12/2026** con OK del usuario, junto con
   `20271231100000` de exportaciones). Para una base nueva: antes,
   `supabase migration list` contra la hosteada: el repo puede ir atrasado.
3. Desplegar el código.

Con el código desplegado y sin el paso 2, nada se rompe: la constancia de
afiliación sigue con el flujo anterior y el resto muestra "no disponible".

## 10. Pendiente

- Exportaciones de §16: hechas aparte, ver [`EXPORTS.md`](./EXPORTS.md)
  ("Participantes de un evento"); su migración `20271231100000` está aplicada
  en la hosteada desde el 06/12.
- La revocación masiva (p. ej. por clave comprometida) no tiene UI: se hace
  sacando la clave del JSON y reemitiendo.
- Certificados por lote desde el panel (emitir para todos los acreditados) no
  existen; los pide cada atleta.
