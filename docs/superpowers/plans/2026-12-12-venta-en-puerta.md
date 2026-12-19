# Venta en puerta: plan de implementación

> **Para agentes:** sub-skill requerida: superpowers:subagent-driven-development (recomendada) o
> superpowers:executing-plans. Los pasos usan checkboxes (`- [ ]`).

**Objetivo:** con un solo toque, seguridad o administración carga nombre, DNI, mail y foto del
comprobante, y la entrada queda habilitada en el acto, con QR en pantalla y mail.

**Arquitectura:**

- `POST /api/tickets/orders/manual` se abre a las cuentas de puerta.
- En transferencia con comprobante, la respuesta trae una URL firmada de subida al bucket de
  comprobantes, con la carpeta igual al id de la orden (lo exige `register_ticket_payment_proof`).
- Ruta nueva `POST /api/tickets/orders/:orderId/door-approve`: verifica que el archivo exista,
  registra el comprobante, aprueba y manda el mail.
- El cliente encadena los tres pasos detrás de un solo botón: crear, subir y aprobar.
- La UI es una hoja nueva, `DoorSaleSheet`, sobre `AdminSheet`.

**Stack:** Express 5 + zod, Supabase Storage (`uploadToSignedUrl`), React 19, CSS con tokens,
Vitest + RTL, Storybook.

**Spec:** `docs/superpowers/specs/2026-12-12-venta-en-puerta-design.md`

## Restricciones globales

- **Rama y destino:** `feat/venta-en-puerta`, sacada de `origin/main`. El PR va a `main` y se
  mergea solo con el OK del usuario en el momento.
- **Sin migraciones** ni cambios a la matriz de roles en la base.
- **Permiso de puerta:** cualquiera de `admin.payments.approve`, `admin.tickets.enable` o
  `admin.checkin.execute`. Esto incluye `seguridad_plu_arg`, que exige `allowSecurityStation: true`
  en el guard. El evento se controla con `assertDoorSaleEvent(req, slug)`, que es nueva:
  - si hay `req.eventScope`, se aplica `assertEventAccess`;
  - si no, y la cuenta tiene `eventId` o `eventSlug`, se aplica `assertEventSlugScope`;
  - una cuenta `seguridad_plu_arg` sin evento asignado recibe 403 (cerrado ante la duda);
  - en cualquier otro caso, la cuenta es global y pasa. Así, una cuenta global de Finanzas sin
    `checkin.execute` sigue vendiendo como hoy. `hasEventScopeAccess` exige `checkin.execute`.
- **Reintentos:** `repo().approve` sobre una orden ya `aprobado` devuelve
  `{ order, tickets, duplicate: true }` (RPC `staff_approve_ticket_order`). Con `duplicate` **no se
  manda mail**, ni en efectivo ni en `door-approve`.
- **Reglas que siguen en el servidor:** precio, cupo, medios habilitados por evento y por tipo, e
  interruptores de cobro.
- **Comprobante:** JPG, PNG, WEBP o PDF, hasta 2 MB después de comprimir
  (`compressPaymentProofFile`). Es obligatorio en transferencia.
- **Archivos acordados con la sesión "Flujo de ventas de entradas":**
  - Sí se tocan: el bloque `/orders/manual` y su schema, la ruta nueva `door-approve`, métodos nuevos
    del repo (solo se agregan), `ticketApi.createManualTicketOrder` y la función nueva
    `approveDoorSale`, la función nueva en `ticketProofService`, `useAppData` (solo
    `createManualTicketSale` y la función nueva `sellAtDoor`), `CheckInAppPage`, `CheckInSection`,
    `App.jsx` (props del puesto) y `AdminPage` (props de `CheckInSection`).
  - i18n: solo un bloque nuevo `admin.ticketOrders.doorSale` en `admin.es.js` y `admin.en.js`.
  - CSS: solo `src/styles/components/door-sale.css`, que es nuevo.
  - No se tocan `POST /orders`, `proof-upload` público, `/orders/:id/approve` ni el checkout público.
- **Fin de línea:** LF y prettier del repo. Los commits se hacen con `git add <archivo>`, nunca por
  bloque (ver la memoria sobre CRLF).

## Puntos a revisar

1. **Corte de red entre crear y aprobar, o recarga del puesto.** Un deploy recarga el puesto solo.
   Para cubrirlo:
   - Un reintento no crea otra orden: usa la misma clave idempotente, guardada también en
     `sessionStorage`.
   - Si `door-approve` encuentra la orden ya aprobada (manual, transferencia, dentro del alcance),
     responde 200 con sus entradas, sin mail y **sin exigir el mismo path**: un replay de
     `/orders/manual` genera otro path.
   - Mientras la hoja está abierta, la puerta queda ocupada para que no entre la recarga
     automática.
2. **Transferencia cerrada para el evento** (override por evento). El servidor responde 409 y la
   hoja tiene que mostrar el mensaje del servidor, no uno genérico.
3. **Una cuenta de puerta intenta aprobar una orden pública pendiente** de su evento usando
   `door-approve` con una ruta inventada. Se rechaza: el archivo tiene que existir en Storage, la
   orden tiene que ser `provider = manual` con `bank_transfer` y no tener un comprobante previo
   distinto.
4. **Puesto de otro evento.** Una cuenta `seguridad_plu_arg` del evento A que vende en el evento B
   recibe 403 y no se crea ninguna orden.
5. **Foto pesada del celular** (más de 2 MB): se comprime. Si después de comprimir sigue pasando
   el límite, se muestra el error en el campo y no se crea la orden.

---

### Tarea 1: Servidor, venta abierta a la puerta y aprobación con comprobante

**Archivos:**
- Modificar: `server/routes/tickets.js`. Se tocan:
  - `createManualOrderSchema`, cerca de la línea 654;
  - la definición de guards, cerca de la 860;
  - `POST /orders/manual`, cerca de la 2043;
  - la ruta nueva va justo después de `/orders/manual`.
- Modificar: `server/modules/ticketing/supabaseTicketRepository.js`. Solo se agregan métodos,
  junto a `createProofUpload`.
- Test: `tests/api.manualTicketOrder.test.js` (se amplía) y
  `tests/api.doorSaleApprove.test.js` (nuevo, mismo armado `withApp` con `ticketRepository`
  inyectado).

**Interfaces:**
- Produce, en el schema:
  - `createManualOrderSchema` suma el campo opcional
    `proof: { fileName: string(1..120), contentType: enum(jpeg|png|webp|pdf), size: int ≤ 2 MiB }`.
  - Con `proof` y `manualPaymentChannel === 'bank_transfer'`, la respuesta 201 es
    `{ order, tickets, approved: false, proofUpload: { path, token } }`.
  - `proof` junto con `cash_pitbull` da 400.
- Produce, en el repo (los tres son nuevos):
  - `createStaffProofUpload(orderId: string, fileName: string) → { path, token }`: igual que
    `createProofUpload`, pero sin `accessToken`.
  - `findOrderForDoorApproval(orderId) → { id, status, provider, manual_payment_channel, payment_proof_path, event_slug } | null`.
  - `proofObjectExists(path) → boolean`: hace `storage.from(PROOF_BUCKET).list(folder, { search: name })`.
  - `registerStaffProof(orderId, path)`: llama a la RPC `register_ticket_payment_proof`.
- Produce, en la ruta `POST /api/tickets/orders/:orderId/door-approve`:
  - Body: `{ proofPath: string }`, validado con `isSafeStorageObjectPath`.
  - Respuesta 200: `{ order, tickets, approved: true }`.
- Produce, el guard: `doorSaleGuard = requirePermission(['admin.payments.approve','admin.tickets.enable','admin.checkin.execute'], { prisma, allowSecurityStation: true }, { mode: 'any', eventScoped: true })`.

- [ ] **Paso 1: Tests que fallan**

  En `tests/api.manualTicketOrder.test.js`:
  - `'seguridad del evento (seguridad_plu_arg) vende en efectivo en su evento'`: 201,
    `approved: true` y se llamó a `approve`.
  - `'seguridad del evento no vende en otro evento'`: 403 y `createOrder` no se llamó.
  - `'seguridad_plu_arg sin evento asignado: 403'`.
  - `'cuenta global con payments.approve y sin checkin.execute sigue vendiendo'`: 201. Usar
    `buildStaffUser` con `permissions` explícitos.
  - `'efectivo en replay (approve devuelve duplicate): 201 sin segundo mail'`.
  - `'coordinador_seguridad vende en su evento'`: 201.
  - `'transferencia con proof devuelve proofUpload con carpeta = id de la orden'`:
    `body.proofUpload.path.startsWith(ORDER_ID + '/')`.
  - `'proof con efectivo responde 400'`.
  - Ajustar `'sin admin.payments.approve responde 403'`, que pasa a ser
    `'sin ningún permiso de puerta responde 403'`, con un rol sin esos tres permisos (por ejemplo
    `plu_arg`).

  En `tests/api.doorSaleApprove.test.js`:
  - `'aprueba una venta en puerta con comprobante y manda el mail'`: 200, `approve` llamado una
    vez y `send` llamado una vez.
  - `'rechaza si el archivo no existe en Storage'`: 400 y `approve` no se llama.
  - `'rechaza una orden pública (provider mercadopago)'`: 409.
  - `'rechaza una ruta de otra carpeta'`: 400.
  - `'reintento sobre orden ya aprobada, aun con otro proofPath: 200 sin segundo mail'`.
  - `'seguridad de otro evento: 403'`.
  - `'transferencia cerrada para el evento: 409 con el mensaje del servidor'`. Este caso va en el
    test de `/orders/manual`, con override `bank_transfer: false`.

- [ ] **Paso 2:** correr `npx vitest run tests/api.manualTicketOrder.test.js tests/api.doorSaleApprove.test.js`.
  Esperado: FAIL, con 403 en lugar de 201 y 404 en la ruta nueva.

- [ ] **Paso 3: Implementar**

  En `/orders/manual`:
  - Cambiar `scopedFinanceWriteGuard` por `doorSaleGuard`.
  - Reemplazar `if (req.eventScope) assertEventAccess(...)` por
    `assertDoorSaleEvent(req, req.validatedBody.eventSlug)`, con la regla de Restricciones globales.
  - En efectivo, si `approve` devuelve `duplicate`, no mandar mail.
  - Rechazar `proof` + efectivo con 400.
  - En transferencia con `proof`, después de `createOrder`, agregar
    `proofUpload = await repo().createStaffProofUpload(created.order.id, proof.fileName)`.

  En `door-approve`:
  1. Buscar la orden; si no existe, 404.
  2. `assertDoorSaleEvent(req, order.event_slug)`.
  3. Exigir `provider === 'manual'` y `manual_payment_channel === 'bank_transfer'`; si no, 409.
  4. Exigir que la carpeta de `proofPath` sea `orderId`; si no, 400.
  5. Si `status === 'aprobado'`, responder 200 con lo que devuelve `repo().approve`
     (`duplicate`), sin mail y sin comparar el path.
  6. Exigir `status === 'pendiente'`; si no, 409.
  7. Exigir que no haya comprobante previo distinto (`payment_proof_path` nulo o igual); si no, 409.
  8. Exigir `proofObjectExists`; si no, 400 con "No encontramos el comprobante. Volvé a subirlo.".
  9. `assertValidationEnabled(toggles, 'ticket')`.
  10. `registerStaffProof`.
  11. `repo().approve(orderId, actor(req))`.
  12. `sendTicketConfirmation` con `runAfterResponse`, el mismo bloque que en `/orders/manual`.

  En `POST /orders/:orderId/door-discard` (mismo `doorSaleGuard` + `staffLimiter`):
  1. Buscar con `findOrderForDoorApproval`.
  2. `assertDoorSaleEvent`.
  3. Aceptar solo `provider === 'manual'`, `status === 'pendiente'` y `payment_proof_path` nulo;
     si no, 409.
  4. `repo().cancel(orderId, 'Venta en puerta descartada', actor(req))`. Llama a la RPC
     `staff_cancel_ticket_order`, que acepta `pendiente` sin comprobante, cancela las entradas y no
     manda mail.
     - **No** se usa `reject`: `reject_ticket_payment_order` exige comprobante (PLU03).
     - La RPC también cancela órdenes `aprobado`, por eso la guarda de `pendiente` del paso 3 es
       obligatoria y va antes.
     - Queda una carrera con un `door-approve` simultáneo, pero solo el mismo dispositivo conoce el
       `orderId` del intento y la hoja serializa las acciones. Riesgo aceptado y anotado en un
       comentario.
  5. Sin mail.
  6. Responder 200 `{ order }`.

  Tests en `tests/api.doorSaleApprove.test.js`:
  - `'door-discard cancela una venta en puerta pendiente sin mandar mail'`: `cancel` llamado con
    `(ORDER_ID, 'Venta en puerta descartada', …)` y `send` no llamado.
  - `'door-discard rechaza una orden con comprobante'`: 409.
  - `'door-discard de una orden aprobada: 409 sin llamar a cancel'`.
  - `'door-discard de otro evento'`: 403.

  Las entradas del reintento (paso 5) salen de `repo().approve`, que con una orden ya aprobada las
  devuelve sin tocar nada.
  Auditoría: en `createOrder` (venta en puerta) pasar `staffActor` con `source: 'door_sale'`. Si el
  payload de la RPC no acepta campos extra, dejarlo en el log estructurado
  `logger.info('tickets.door_sale', { orderId, channel, actor })`. No se agrega columna.

- [ ] **Paso 4:** correr los dos tests del paso 2 más `npx vitest run tests/api.eventScopeContract.test.js`.
  Esperado: PASS. Si el test de contrato pide declarar la ruta nueva, declararla ahí como ruta con
  alcance por evento.

- [ ] **Paso 5: Commit**

  ```
  feat(entradas): venta en puerta abierta a seguridad con aprobación por comprobante
  ```

### Tarea 2: Cliente, orquestación de un solo toque

**Archivos:**
- Modificar: `src/services/ticketApi.js`.
  - `createManualTicketOrder` acepta `proof` y devuelve `proofUpload`.
  - Nueva: `approveDoorSale(orderId, proofPath) → { order, tickets, approved }`, con el mismo
    camel-casing.
- Modificar: `src/services/ticketProofService.js`.
  - Nueva: `uploadDoorSaleProof({ path, token }, preparedFile) → { storagePath }`.
  - Nueva: `prepareDoorSaleProof(file) → File`: valida tipo y tamaño y comprime. Si sigue pesando
    más de 2 MB, lanza `ApiError` 400.
- Modificar: `src/lib/roles.js`.
  - Nueva: `canSellAtDoor(subject)`, que es
    `hasAnyPermission(subject, ['admin.payments.approve','admin.tickets.enable','admin.checkin.execute'])`.
- Modificar: `src/hooks/useAppData.js`.
  - Nueva: `sellAtDoor(payload, proofFile) → { order, tickets, approved } | { error }`, expuesta
    en el objeto que devuelve el hook.
- Test: `tests/doorSaleFlow.test.js`, nuevo, con `ticketApi` y `ticketProofService` mockeados
  **completos** (ver la memoria sobre el mock parcial).

**Interfaces:**
- Consume: lo que produce la Tarea 1.
- Produce: `sellAtDoor(payload: { eventSlug, attendees:[{fullName,dni,ticketTypeId}], buyer:{name,email}, manualPaymentChannel }, proofFile: File|null)`.
  - El comprobante es obligatorio si el canal es `bank_transfer`.
  - La lógica pura del encadenado vive en `src/services/doorSaleService.js`, como
    `runDoorSale({ create, prepare, upload, approve }, payload, proofFile, attemptRef)`, y
    `useAppData` solo la cablea. Así se respeta la regla de lógica en `src/services/`.
  - `attemptRef.current = { fingerprint, idempotencyKey, created?, storagePath? }`.
  - El intento se persiste en `sessionStorage` (clave `plu.doorSale.attempt`) para sobrevivir a una
    recarga.
  - Nueva: `discardDoorSale(attemptRef)`. Si el intento ya tiene `created`, llama a
    `ticketApi.discardDoorSale(orderId)` (`POST /orders/:orderId/door-discard`) y después limpia
    el intento. Una orden manual pendiente retiene cupo 24 h (`v_hold_minutes = 1440`) y los crons
    de producción no son confiables, por eso no alcanza con esperar a que venza.

- [ ] **Paso 1: Tests que fallan (`runDoorSale`)**
  - `'efectivo: crea y devuelve aprobado sin subir nada'`.
  - `'transferencia: crea, sube y aprueba en ese orden'`: verificar el orden de las llamadas.
  - `'si falla la subida, el reintento no vuelve a crear la orden'`: `create` se llama una vez en
    total.
  - `'si falla door-approve, el reintento no vuelve a subir'`.
  - `'transferencia sin archivo: error antes de crear'`.
  - `'cambiar los datos cambia la clave idempotente'`.
  - `'un intento guardado en sessionStorage se retoma tras recargar'`.
- [ ] **Paso 2:** correr `npx vitest run tests/doorSaleFlow.test.js`. Esperado: FAIL, porque el
  módulo no existe.
- [ ] **Paso 3:** implementar `runDoorSale`, las funciones de servicio y `canSellAtDoor`, y cablear
  `sellAtDoor` en `useAppData`. Mismo gate de sesión demo que `createManualTicketSale`. Al terminar
  bien, se limpia `attemptRef` y se refresca con `void refreshPendingTicketOrders()`.
- [ ] **Paso 4:** correr el mismo comando. Esperado: PASS.
- [ ] **Paso 5: Commit**

  ```
  feat(entradas): venta en puerta en un solo paso desde el cliente
  ```

### Tarea 3: Hoja "Venta en puerta" y su lugar en el puesto y en Seguridad

**Archivos:**
- Crear: `src/components/admin/DoorSaleSheet.jsx` (importa `../../styles/components/door-sale.css`).
- Crear: `src/styles/components/door-sale.css`.
- Crear: `src/components/admin/DoorSaleSheet.stories.jsx`, con estados Vacía, Con errores,
  Enviando y Lista (con QR), en tema claro y oscuro.
- Modificar: `src/i18n/locales/admin.es.js` y `admin.en.js`, solo el bloque nuevo
  `ticketOrders.doorSale`.
- Modificar: `src/pages/CheckInAppPage.jsx`. Acción "Venta en puerta" en la cabecera del puesto,
  visible si llega `onSellAtDoor`.
- Modificar: `src/pages/admin/CheckInSection.jsx`. Lo mismo, en la barra de la sección.
- Modificar: `src/App.jsx`. El puesto recibe `onSellAtDoor={canSellAtDoor(app.session) ? app.sellAtDoor : undefined}`.
- Modificar: `src/pages/AdminPage.jsx` y `src/pages/OrganizerAppPage.jsx`. Pasan `onSellAtDoor` a
  `CheckInSection` con el mismo gate.
- Test: `tests/doorSaleSheet.render.test.jsx`, nuevo.

**Interfaces:**
- Consume: `sellAtDoor` y `canSellAtDoor` de la Tarea 2.
- Props de `DoorSaleSheet`:
  `{ eventSlug, eventTitle, ticketTypes, onSell(payload, file) → Promise<result>, onClose }`.
  - Reusa `SoldTicketQr` de `ManualTicketSaleDialog.jsx`. Exportarlo desde ahí como export
    nombrado, sin duplicarlo.
  - Reusa `manualUnitPrice`, también exportado desde `ManualTicketSaleDialog.jsx`.
  - Valida con `validateTicketAttendees` y `validateTicketBuyer`.

**La hoja, en una sola pantalla y pensada para el celular:**
- Encabezado con "Venta en puerta" y el título del evento.
- Tipo de entrada: tarjetas seleccionables con el precio. Si hay un solo tipo activo, queda
  preelegido.
- Nombre y apellido, DNI (`inputMode="numeric"`) y mail (`type="email"`). El comprador es la misma
  persona: `buyer.name = fullName`.
- Medio de pago: control segmentado Transferencia | Efectivo, con Transferencia por defecto.
- Comprobante, visible solo en transferencia:
  - un área grande "Sacar foto o elegir archivo" con
    `<input type="file" accept="image/*,application/pdf" capture="environment">`;
  - miniatura de la imagen, o nombre del archivo si es PDF, con "Cambiar".
- Botón primario grande "Habilitar entrada" con el total.
- Mientras se envía, el estado por etapas cambia el texto del botón: "Creando…", "Subiendo
  comprobante…", "Habilitando…".
- Al terminar: sello de confirmación, QR grande, código de puerta, "Enviamos la entrada a
  {email}", y los botones "Otra venta" (conserva tipo y medio) y "Cerrar".
- Error del servidor, tal como lo devuelve, en una franja `role="alert"` sobre el botón. Incluye
  DNI duplicado, cupo y canal cerrado. Al reintentar se usa la misma orden.
- El mail se repite en grande sobre el botón ("La entrada va a {email}") para detectar un error
  de tipeo antes de confirmar.
- Si hay un intento a medias, la hoja ofrece "Descartar venta", que llama a `discardDoorSale`.
- Mientras la hoja está montada, la puerta queda ocupada.
  - `setDoorBusy` es un booleano único y el escáner lo apaga, así que se pasa a **contador**:
    `acquireDoorBusy() → release` en `src/lib/doorActivity.js`, solo agregado.
  - `setDoorBusy` queda como está para el escáner.
  - `isDoorBusy` devuelve true si `busy` está prendido o el contador es mayor que 0.
  - Test en `tests/doorActivity.test.js`: `'acquireDoorBusy mantiene ocupado aunque el escáner haga
    setDoorBusy(false)'`.

**Estilo:** solo tokens de `palette.css` y `variables.css`.
- Oro solo como acento: el botón primario y el sello.
- Barlow en el titular.
- Objetivos táctiles de 44 px o más y foco visible.
- `transform` y `opacity` con `--motion-*` y `--ease-*` en la entrada del resultado, con
  `prefers-reduced-motion`.
- Sin `transition: all`.
- Verificar el tema claro, que hereda de dark (ver la memoria sobre light).

- [ ] **Paso 1: Tests que fallan** (`tests/doorSaleSheet.render.test.jsx`)
  - `'con un solo tipo activo queda preelegido'`.
  - `'transferencia sin comprobante muestra error y no llama a onSell'`.
  - `'efectivo oculta el comprobante'`.
  - `'DNI inválido muestra el error junto al campo'`.
  - `'venta lista muestra el código de puerta y el mail'`.
  - `'Otra venta conserva tipo y medio y limpia la persona'`.
  - `'error del servidor aparece en role=alert y el botón vuelve a estar habilitado'`.
- [ ] **Paso 2:** correr `npx vitest run tests/doorSaleSheet.render.test.jsx`. Esperado: FAIL.
- [ ] **Paso 3:** implementar la hoja, el CSS, los textos y el cableado en el puesto, en
  `CheckInSection`, en `App`, en `AdminPage` y en `OrganizerAppPage`.
- [ ] **Paso 4:** correr el test del paso 2 más `npx vitest run tests/manualTicketSale.render.test.jsx`.
  Esperado: PASS.
- [ ] **Paso 5: Commit**

  ```
  feat(entradas): hoja de venta en puerta en el puesto y en Seguridad
  ```

### Tarea 4: Verificación completa y PR a main

- [ ] Correr `npm run lint`, `npm test` y `npm run build`. Esperado: 0 errores. Comparar contra la
  línea base de rojos heredados (memoria "Suite verde salvo 3 ajenos") y reportar la salida real.
- [ ] QA visual en Storybook (`globals=theme:` en la URL): 390 px, 768 px y 1280 px, en claro y en
  oscuro, para los cuatro estados.
- [ ] QA del puesto con `dev:web` y la API simulada por `page.route`. No usar `npm run dev`, que
  corre jobs contra la hosteada.
- [ ] Avisar a la sesión "Flujo de ventas de entradas" la lista final de archivos y de hunks de
  `tickets.js`.
- [ ] Abrir `gh pr create --base main`, esperar el CI y **pedir el OK del usuario antes de
  mergear**. Después, cherry-pick a `dev` con un PR propio (memoria "Integrar ramas squasheadas").
