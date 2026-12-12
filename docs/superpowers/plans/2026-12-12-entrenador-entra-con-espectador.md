# Entrenador entra con su credencial Espectador — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En la puerta general, una credencial del juego que no abre la general (ENTRENADOR) entra a través de su hermana que sí la abre (Espectador), por QR, código dictado o lista, con y sin señal.

**Architecture:** La base redirige el ingreso a la hermana antes de cualquier validación (autoridad). El preview del servidor, la lista del panel y el veredicto sin señal lo anticipan con un `admitVia` que la ficha muestra en ámbar. Sin señal, el puesto sustituye la entrada por la de la hermana y encola su token.

**Tech Stack:** PostgreSQL (Supabase, plpgsql), Express 5, React 19, Vitest, Storybook.

**Spec:** `docs/superpowers/specs/2026-12-12-entrenador-entra-con-espectador-design.md`

Worktree: `C:\Users\Equipo\Desktop\Hobbies\PLU-Front-coach-espectador`, rama `feat/entrenador-entra-con-espectador` (desde `origin/dev`).

## Global Constraints

- Hermana = mismo `bundle_id` **y** mismo `ticket_type_id`, otra fila, que abre `gate_tickets` (scopes vacíos/nulos cuentan como `gate_tickets`).
- La redirección solo aplica con zona del puesto exactamente `'gate_tickets'`. Zona nula o cualquier otra: comportamiento de hoy.
- El resultado de `staff_check_in_ticket` mantiene `ticket` = credencial **escaneada** (mismo `qr_token` y `credential_generation`): `staff_accredit` (20280103100000) lo compara y si difiere levanta PLUE2.
- Campos nuevos del resultado SQL: `admittedVia: 'bundle_sibling'`, `admittedTicketId`, `admittedCredentialLabel`.
- Objeto de UI: `admitVia: { credentialLabel: string|null, scannedLabel: string|null }`.
- Copy (es): "Entra con su credencial {{credential}}" + "Mostró: {{scanned}}"; billetera: "Mostrá este en la puerta principal". Copy (en): "Enters with their {{credential}} credential" / "Showed: {{scanned}}" / "Show this one at the main gate".
- Sin dependencias nuevas; tokens de `palette.css`/`variables.css`; i18n en `src/i18n/locales/{admin.,}{es,en}.js`.
- Nada de esto va a `main` ni a la base hosteada hasta después del 13/12.
- Archivos nuevos en LF (ver memoria de CRLF): `git add --renormalize` antes de commitear si hace falta.

## Review Focus

1. Juego con el Espectador **ya usado hoy** y escanean el ENTRENADOR en la general → "Ya ingresó con su credencial Espectador" (PLU06), nunca un segundo ingreso. Test: Task 1 (SQL), Task 2 (preview), Task 4 (offline).
2. ENTRENADOR 1 DÍA cuyo juego quedó trabado **ayer** → error de vigencia de la hermana (PLU14), y la credencial escaneada sin cambios. Test: Task 1.
3. Sin señal: entra con el ENTRENADOR y después escanean el Espectador → "Ya usado" (no dos ingresos en la cola). Test: Task 4.
4. Entrada en calor con el ENTRENADOR → igual que hoy (entra); con el Espectador en el calor → `wrong_zone` igual que hoy. Test: Task 1 y Task 2.
5. Credencial sin juego o juego sin hermana de general (p. ej. "Invitado especial" de un solo QR) en la general con scopes ajenos → PLU16 como hoy. Test: Task 1 y Task 3.

---

### Task 1: La base redirige el ingreso a la hermana

**Files:**
- Create: `supabase/migrations/20280130100000_coach_enters_with_spectator_credential.sql`
- Create: `supabase/tests/coach_enters_with_spectator.sql`
- Modify: `.github/workflows/ci.yml` (sumar `coach_enters_with_spectator` a la lista de flows SQL, línea ~211)

**Interfaces:**
- Produces: `plu_private.ticket_bundle_gate_sibling(p_ticket_id uuid) returns uuid` (id de la hermana que abre la general, menor `sort_order` de `ticket_type_credentials` por etiqueta, luego `id`; null si no hay). `revoke all ... from public, anon, authenticated`.
- Produces: `public.staff_check_in_ticket(uuid, text, text, text)` misma firma; resultado `{ ticket, checkIn, admittedVia?, admittedTicketId?, admittedCredentialLabel? }`.

- [ ] **Step 1: Escribir el test SQL** `supabase/tests/coach_enters_with_spectator.sql`, mismo formato que `supabase/tests/ticket_bundle_one_entry_per_person.sql` (begin; `do $flow$` con reloj real; rollback). Tipo `first_entry_day`/`once_total` con jornadas ayer/hoy/mañana. Juegos:
  - **A** (Espectador `gate_tickets` + ENTRENADOR `athletes_coaches`): `staff_check_in_ticket(A_coach, 'Puerta', 'staff:test', 'gate_tickets')` → `result->>'admittedVia' = 'bundle_sibling'`, `result->>'admittedTicketId' = A_spec.id`, `result->'ticket'->>'qr_token' = A_coach.qr_token`; existe `check_ins` con `ticket_id = A_spec.id` y **no** con `A_coach.id`; `A_coach.access_activated_at` sigue null. Luego `staff_check_in_ticket(A_spec, …, 'gate_tickets')` → PLU06. Luego `staff_check_in_ticket(A_coach, 'Entrada en calor', …, 'athletes_coaches')` → entra (sin `admittedVia`).
  - **B**: Espectador entra primero por la general; después ENTRENADOR en la general → PLU06.
  - **C**: juego trabado ayer (`plu_private.lock_ticket_bundle_entry_day(C_spec.id, now() - interval '1 day')`); ENTRENADOR en la general → PLU14; `C_coach` sin cambios.
  - **D**: ENTRENADOR en la general con zona nula (`p_zone_scope => null`) → entra sobre `D_coach` (sin `admittedVia`), comportamiento de hoy.
  - **E**: ticket suelto (sin `bundle_id`) con scopes `{athletes_coaches}` en la general → PLU16.
  - **F**: Espectador en `athletes_coaches` → PLU16 (sin cambios).
  - **G (motor)**: `public.staff_accredit(...)` con el token de `G_coach` y zona `gate_tickets` (firma en 20280103100000:130) → operación `succeeded`, `check_ins.ticket_id = G_spec.id`, sin PLUE2.
  - Assert de cierre: `pg_get_functiondef('public.staff_check_in_ticket(uuid,text,text,text)'::regprocedure)` contiene `ticket_bundle_gate_sibling` y `ticket_bundle_sibling_entry`.

- [ ] **Step 2: Correr el test y verlo fallar**

Run (Supabase local levantado, ver memoria "Levantar local con dev:local"): `npx supabase db reset` y luego `docker exec -i supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/coach_enters_with_spectator.sql`
Expected: FAIL en el juego A con PLU16 ("La credencial no habilita esta zona.").

- [ ] **Step 3: Escribir la migración.** Copiar el cuerpo vigente de `staff_check_in_ticket` de `20280115100000` (líneas 75–166; `ticket_bundle_sibling_entry` vigente es la de `20280123100000`, no se toca) y cambiar, marcado con comentarios "12/12":
  - Declarar `v_scanned public.tickets; v_gate_sibling uuid;`.
  - Inmediatamente después del chequeo `v_ticket.qr_token is distinct from p_qr_token` y **antes** del chequeo de `status`: si `p_zone_scope = 'gate_tickets'` y `not ('gate_tickets' = any(coalesce(v_ticket.credential_scopes, array['gate_tickets'])))` → `v_gate_sibling := plu_private.ticket_bundle_gate_sibling(v_ticket.id)`; si no es null: `v_scanned := v_ticket;` y `select * into v_ticket from public.tickets where id = v_gate_sibling;` (el juego ya está bloqueado por `lock_ticket_bundle`). Todo lo que sigue corre sobre la hermana.
  - Return: si `v_scanned.id is not null` → `jsonb_build_object('ticket', to_jsonb(v_scanned), 'checkIn', to_jsonb(v_checkin), 'admittedVia', 'bundle_sibling', 'admittedTicketId', v_ticket.id, 'admittedCredentialLabel', v_ticket.credential_label)`; si no, el return de hoy.
  - Auditoría: `metadata` suma `'scannedTicketId', v_scanned.id` cuando corresponde.
  - Mismos revoke/grant. Encabezado explicando la decisión (12/12, pedido del usuario) y que `staff_accredit` no cambia por el contrato de `ticket`.

- [ ] **Step 4: Correr el test y verlo pasar.** Mismo comando del Step 2 tras `npx supabase db reset`. Expected: termina sin error. Correr también `ticket_bundle_one_entry_per_person`, `ticket_bundle_entry_day_flow`, `competitor_coach_warmup_flow`, `warmup_pass_flow` (mismos comandos): sin error.

- [ ] **Step 5: Tests de texto de migraciones.** Run: `npx vitest run tests/ticketCheckinRejectionCodesAgainMigration.test.js tests/checkinScanRejectionCodesMigration.test.js`. Si alguno busca "la última definición de `staff_check_in_ticket`" y exige textos (códigos PLU, `qr_token is distinct from`), la nueva los conserva. Expected: PASS.

- [ ] **Step 6: Commit**
```bash
git add supabase/migrations/20280130100000_coach_enters_with_spectator_credential.sql supabase/tests/coach_enters_with_spectator.sql .github/workflows/ci.yml
git commit -m "feat(puerta): el ENTRENADOR entra por la general con su credencial Espectador"
```

### Task 2: El preview del puesto lo anticipa

**Files:**
- Modify: `server/modules/checkin/stationPreviewVerdict.js`
- Modify: `server/routes/tickets.js` (preview ~4278, búsqueda por DNI ~3602, respuesta ~4352, metadata del escaneo confirmado)
- Test: `tests/stationPreviewVerdict.test.js`, `tests/api.securityCheckinActions.test.js`

**Interfaces:**
- Consumes: resultado SQL de Task 1 (`admittedVia`, `admittedCredentialLabel`).
- Produces: `export async function bundleGateSibling(client, ticketId) -> Promise<{ ticketId: string, credentialLabel: string|null } | null>` en `stationPreviewVerdict.js` (misma consulta que `siblingEntered`: mismo `bundle_id` y `ticket_type_id`, `opensGeneralGate`, primera por `credential_label`).
- Produces: `stationPreviewVerdict` devuelve, para la credencial que no abre la general con hermana disponible, `{ outcome: 'identified', admitVia: { credentialLabel, scannedLabel } }`. `scannedLabel` sale de `target.holder?.credential_label ?? ticket?.credential_label`.
- Produces: la respuesta de `POST` del puesto suma `admitVia` cuando `outcome === 'identified'` y el veredicto lo trae, y cuando el ingreso confirmado devuelve `admittedVia` (`{ credentialLabel: admittedCredentialLabel, scannedLabel }`).

- [ ] **Step 1: Tests que fallan** en `tests/stationPreviewVerdict.test.js` (con el cliente falso que ya usa el archivo):
  - `'ENTRENADOR en la general con Espectador libre: identificado vía la hermana'` → `{ outcome: 'identified', admitVia: { credentialLabel: 'Espectador', scannedLabel: 'ENTRENADOR' } }`.
  - `'ENTRENADOR en la general con Espectador usado hoy: already_used PLU06'` → `{ outcome: 'already_used', errorCode: 'PLU06', siblingCredential: 'Espectador' }`.
  - `'ENTRENADOR en la general sin hermana de general: wrong_zone'` → `{ outcome: 'wrong_zone', errorCode: 'PLU16' }`.
  - `'ENTRENADOR en athletes_coaches: sin cambios (null)'`.
  - `'Espectador en athletes_coaches: wrong_zone'`.
  En `tests/api.securityCheckinActions.test.js`: preview de un ENTRENADOR en puesto `gate_tickets` responde `outcome: 'identified'` y `admitVia.credentialLabel === 'Espectador'`; confirmación con repo que devuelve `{ admittedVia: 'bundle_sibling', admittedCredentialLabel: 'Espectador' }` responde `outcome: 'checked_in'` con `admitVia`.

- [ ] **Step 2: Run** `npx vitest run tests/stationPreviewVerdict.test.js tests/api.securityCheckinActions.test.js` → FAIL (hoy devuelve `wrong_zone`).

- [ ] **Step 3: Implementar.** En `stationPreviewVerdict`, rama ticket: si la zona no se abre y `zoneScope === 'gate_tickets'`, pedir `bundleGateSibling`; sin hermana → `wrong_zone` como hoy; con hermana → seguir con los chequeos de hoy (`hasCheckInWithKey` sobre **la hermana** y `siblingEntered`), y si nada rechaza devolver el `identified` con `admitVia`. En la ruta: `if (early)` → usar `early.outcome` y guardar `early.admitVia`; en la búsqueda por DNI tratar `early?.outcome === 'identified'` como usable; tras `repo().checkIn(...)` guardar el resultado y, si trae `admittedVia`, sumar `scan.metadata.admittedVia = 'bundle_sibling'` y armar `admitVia`; `res.json` suma `...(admitVia ? { admitVia } : {})`. El motor (`accreditWithEngine`) devuelve el `verdict`: leer `admittedVia` de su resultado si lo expone; si no, no se muestra la marca (el ingreso igual queda bien).

- [ ] **Step 4: Run** el mismo comando → PASS. Luego `npx vitest run tests/api.stationOffline.test.js tests/api.doorPrivacyRoutes.test.js tests/api.competitorCoachWarmup.test.js` → PASS.

- [ ] **Step 5: Commit** `git commit -m "feat(puesto): el preview anticipa el ingreso con la credencial Espectador"` (con los archivos de la tarea).

### Task 3: Lista del panel y zona del cliente

**Files:**
- Modify: `src/services/checkinScanService.js`
- Modify: `src/hooks/useCheckInWorkspace.js` (~1987)
- Test: `tests/checkinScanClassification.test.js` (o el test que ya cubra `admitBlockReason`; si no hay, `tests/checkinScanService.admitVia.test.js`)

**Interfaces:**
- Produces: `export function findBundleGateSibling(rows, row) -> row|null` (mismo `bundleId` y `ticketTypeId`, otra fila, `credentialOpensZone(sibling.credentialScopes, 'gate_tickets')`).
- Produces: `admitBlockReason(row, { canCheckIn, zoneScope, gateSibling = null })` → `null` en vez de `'zone'` cuando `zoneScope === 'gate_tickets'` y hay `gateSibling`; si `gateSibling` ya tiene ingreso hoy (`gateSibling.checkedInAt` en la misma jornada o `status === 'usada'`) → `'used'` (razón nueva; i18n en Task 5).
- Produces: `applyTicketZoneOutcome(resolved, zoneScope, { gateSibling = null } = {})` → con hermana en la general deja `outcome` como está y suma `admitVia: { credentialLabel: gateSibling.credentialLabel ?? null, scannedLabel: row.credentialLabel ?? null }`.

- [ ] **Step 1: Tests que fallan:** `findBundleGateSibling` encuentra al Espectador del mismo juego y tipo, ignora otro tipo y otro juego; `admitBlockReason(coachRow, { canCheckIn: true, zoneScope: 'gate_tickets', gateSibling: specRow })` → `null`; con `specRow` usada → `'used'`; sin `gateSibling` → `'zone'`; con `zoneScope: 'athletes_coaches'` y `specRow` → mismo resultado que hoy; `applyTicketZoneOutcome` con hermana → `outcome: 'ready'` y `admitVia.credentialLabel === 'Espectador'`.
- [ ] **Step 2: Run** `npx vitest run <archivo>` → FAIL.
- [ ] **Step 3: Implementar** y pasar `gateSibling: findBundleGateSibling(rows, row)` desde `useCheckInWorkspace` en `canAdmitRow`/`admitBlockReason` (filas = las de la lista vigente del workspace).
- [ ] **Step 4: Run** el archivo + `npx vitest run tests/checkinFailure.test.js` → PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(panel): la lista deja ingresar al ENTRENADOR por la general vía su Espectador"`.

### Task 4: Sin señal

**Files:**
- Modify: `src/lib/offlineCheckinDb.js`
- Modify: `src/services/offlineScanVerdict.js`
- Modify: los que llaman a `withBundleSibling` (grep: `src/services/securityStation.js` y el escáner del panel)
- Test: `tests/offlineCheckinSync.test.js` (o `tests/offlineScanVerdict.test.js` si existe)

**Interfaces:**
- Produces: `export function bundleGateSiblingEntry(allowlist, entry) -> entry|null` en `offlineCheckinDb.js` (usa `indexFor(allowlist).ticketsByBundle`, misma regla de hermana, `opensGeneralGate`).
- Produces: `export function withBundleGateSibling(allowlist, found, zoneScope) -> found` → si `zoneScope === 'gate_tickets'`, `found.kind === 'ticket'`, la entrada no abre la general y hay hermana: `{ ...found, entry: siblingEntry, admitVia: { credentialLabel: siblingEntry.credentialLabel ?? null, scannedLabel: found.entry.credentialLabel ?? null } }`. Se aplica **antes** de `withBundleSibling`.
- Produces: `buildOfflineScanResult` propaga `found.admitVia` al resultado. Decisión: sin señal se encola **el token de la hermana** (no el escaneado), así el `checkedInLocally` queda en la fila correcta y la sincronización no depende de la redirección SQL.

- [ ] **Step 1: Tests que fallan:** lista con juego Espectador+ENTRENADOR; escanear ENTRENADOR en `gate_tickets` → `outcome: 'ready'`, `row.qrToken === spec.qrToken`, `admitVia.credentialLabel === 'Espectador'`; tras marcar `checkedInLocally` en el Espectador, escanear el Espectador → `already_used`; escanear el ENTRENADOR de nuevo → `already_used`; ENTRENADOR en `athletes_coaches` → sin cambios; Espectador con `checkedInAt` de hoy desde la lista y ENTRENADOR en la general → `already_used`.
- [ ] **Step 2: Run** `npx vitest run <archivo>` → FAIL.
- [ ] **Step 3: Implementar** las dos funciones, la propagación y las llamadas (`withBundleSibling(allowlist, withBundleGateSibling(allowlist, found, zoneScope), now)`). En `securityStation.js`, el resultado del puesto suma `admitVia` como hoy suma `usedBy`.
- [ ] **Step 4: Run** el archivo + `npx vitest run tests/api.stationOffline.test.js` → PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(puesto): sin señal el ENTRENADOR entra por la general con su Espectador"`.

### Task 5: La ficha del puesto y del panel

**Files:**
- Modify: `src/components/admin/SecurityStationResult.jsx` (+ su CSS en `src/styles/`, el archivo que ya estiliza `.station-result`)
- Modify: `src/pages/SecurityStationPage.jsx` (~1161, pasar `admitVia={scan.admitVia ?? null}`)
- Modify: `src/components/admin/CheckInScanResult.jsx` (mostrar la misma marca)
- Modify: `src/i18n/locales/admin.es.js`, `src/i18n/locales/admin.en.js`
- Test/Stories: `src/components/admin/SecurityStationResult.stories.jsx`, `src/components/admin/CheckInScanResult.stories.jsx`

**Interfaces:**
- Consumes: `admitVia` de Tasks 2–4.
- Produces: prop `admitVia` en `SecurityStationResult`; claves `securityGate.station.admitVia.title` ("Entra con su credencial {{credential}}"), `securityGate.station.admitVia.scanned` ("Mostró: {{scanned}}"), y la razón de lista `used` donde viven las demás razones de `admitBlockReason` (es: "Ya ingresó con su otra credencial").

- [ ] **Step 1: Story que falla:** `SecurityStationResult` historia `IdentifiedViaSpectator` (status `identified`, person entrenador, `admitVia: { credentialLabel: 'Espectador', scannedLabel: 'ENTRENADOR' }`) con `play` que espera el texto "Entra con su credencial Espectador" y "Mostró: ENTRENADOR"; ídem `CheckedInViaSpectator` (status `checkin_ok`). Una en `CheckInScanResult.stories.jsx`.
- [ ] **Step 2: Run** `npx vitest run --project storybook src/components/admin/SecurityStationResult.stories.jsx` → FAIL.
- [ ] **Step 3: Implementar** una franja ámbar arriba del nombre (`<p className="station-result__via">` con ícono `CircleAlert` de lucide, ya usado), colores con los tokens de advertencia existentes (los que usa `data-outcome="wrong_zone"`), texto legible en light y dark (contraste AA). Incluir el texto en la región `aria-live`. Sin animaciones nuevas.
- [ ] **Step 4: Run** el comando del Step 2 y el de `CheckInScanResult.stories.jsx` → PASS. Verificación visual en Storybook: mobile 375, tablet, desktop, light y dark (ver memoria "QA visual con Storybook": tema por `globals=theme:`).
- [ ] **Step 5: Commit** `git commit -m "feat(puesto): la ficha avisa que entra con su credencial Espectador"`.

### Task 6: "Mis entradas" dice cuál mostrar en la puerta

**Files:**
- Modify: `src/components/ui/BuyerTicketsWallet.jsx` (donde muestra `pages.tickets.credentialOpens`, ~436 y ~593)
- Modify: `src/i18n/locales/es.js`, `src/i18n/locales/en.js`
- Story: el `.stories.jsx` de `BuyerTicketsWallet`

**Interfaces:**
- Produces: clave `pages.tickets.showAtMainGate` ("Mostrá este en la puerta principal" / "Show this one at the main gate").
- Nota: el orden ya es correcto (`groupCredentialsByBundle` pone primero la primaria, que es el Espectador). No se reordena.

- [ ] **Step 1: Story que falla:** juego Espectador+ENTRENADOR; con el Espectador seleccionado se ve "Mostrá este en la puerta principal"; con el ENTRENADOR no; entrada de un solo QR no la muestra.
- [ ] **Step 2: Run** `npx vitest run --project storybook <story>` → FAIL.
- [ ] **Step 3: Implementar:** mostrar la leyenda solo si el juego tiene ≥2 credenciales y la seleccionada abre `gate_tickets` (`credentialOpensZone(scopes, 'gate_tickets')`).
- [ ] **Step 4: Run** → PASS; revisar en mobile light/dark.
- [ ] **Step 5: Commit** `git commit -m "feat(entradas): el QR de Espectador dice que es el de la puerta principal"`.

### Task 7: Verificación completa y PR a dev

- [ ] **Step 1:** `npm run lint` → 0 errores.
- [ ] **Step 2:** `npm test` → verde salvo los rojos preexistentes documentados (comparar con `origin/dev` si algo falla fuera de lo tocado).
- [ ] **Step 3:** `npm run build` → OK.
- [ ] **Step 4:** Push de la rama y PR a `dev` (nunca a `main`), con el resumen, la nota de liberación del spec (comparar `pg_get_functiondef` en la hosteada antes de aplicar) y que la migración **no** se aplica en la hosteada hasta después del 13/12. Esperar CI y mergear a dev (squash) según la práctica del repo.
