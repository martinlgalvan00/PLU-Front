# QR: confirmación de Seguridad y credencial — estado

El usuario lo decidió el 07/12/2026 e implementó ese mismo día en la rama
`feat/qr-confirmacion-seguridad`, sobre `feat/puerta-premium`. **Toca el escáner y la
puerta, que están congelados hasta después del Pitbull Classic (13/12). No mergear antes
sin OK del usuario.**

## Qué hace

### 1. Seguridad confirma antes de registrar

- `POST /api/tickets/checkin/station` acepta `mode: 'preview' | 'commit'`.
  - **preview**: identifica a la persona y devuelve `outcome: 'identified'` con la ficha.
    No escribe `check_ins` ni `scan_events`.
  - Los rechazos que se deciden sin escribir salen como siempre y quedan registrados: no
    encontrada, otro evento, zona (`PLU16`) y evento cerrado.
  - **Sin `mode` o con `commit`**: es el ingreso de siempre. Revalida todo desde cero, y el
    uso único lo sigue garantizando Postgres.
- El preview **no adelanta** "ya ingresó", las ventanas de acceso ni el estado de la
  entrada. Leer eso sin escribir no es confiable, por ejemplo con entradas de varios días.
  Lo dice el commit.
- No hay token de confirmación: el commit reenvía el código. Un código dictado cuenta dos
  veces en `doorCodeLookupLimiter`, que permite 90 por minuto por cuenta. Alcanza.
- Un server viejo ignora `mode` y acredita directo. El puesto muestra ese resultado tal cual.

### 2. Puesto (`SecurityStationPage`)

- Fuera del molinete, leer un QR o enviar un código abre la ficha "Cotejá y confirmá el
  ingreso", con **Confirmar ingreso** y **No pasa**.
  - El botón de confirmar recibe el foco, así que Enter confirma. Esc cancela.
  - La ficha se cierra sola a los 45 s sin registrar nada.
  - Con la ficha abierta, la cámara queda en pausa y atenuada.
- "No pasa" muestra "No pasa · el ingreso no se registró".
- El botón del código manual dice "Verificar" en vez de "Registrar".
- **Sin señal**: el preview usa la lista (`scanStationOffline({ preview: true })`) sin
  encolar. Confirmar vuelve a validar contra la lista y recién ahí encola.
- **Molinete (`kiosk`)**: sin confirmación, como antes.
- **El escáner del panel admin no cambió**: sigue registrando directo.

### 3. Lectura de QR en iPhone (sin BarcodeDetector)

- `jsQR` no encontraba los ojos redondos (`cornersDotOptions: 'dot'`) del QR de marca cuando
  el QR llenaba el cuadro. Ahora el centro del ojo es cuadrado; los puntos siguen redondeados
  y el logo sigue al centro.
- `qrScanRegion` alterna dos pasadas por cuadro: el cuadro entero reducido a 480 px y el
  centro de 480 × 480 sin reducir. Esto lee el QR lejano, a un brazo de distancia.
  - Medido en un cuadro de 1280 × 720, con tamaños de 120 a 700 px: antes leía 43 de 59,
    ahora 57.
  - La story `UI/CredentialDoorPass › Listo` falla si algún tamaño entre 160 y 700 px deja
    de leerse.

### 4. Pase de puerta del atleta

- Reloj "En vivo" con segundos bajo el QR y un anillo que barre por fuera del blanco, sin
  tocar los módulos.
  - Una captura reenviada queda congelada.
  - Con movimiento reducido el anillo queda quieto y el reloj sigue.
  - Es un cotejo visual, no una medida de seguridad.
- El código para dictar ya no se parte en dos renglones.

### 5. Tutorial del puesto

- Botón **Tutorial** en el encabezado del puesto (y aviso la primera vez). Mientras está
  abierto la cámara se apaga.
- Reusa `DoorTutorial` (ahora parametrizable) con siete capítulos. Videos en
  `public/tutorials/seguridad/`.
  - Uno por tipo de QR, primero:
    - **QR de atleta** (`athlete`): el QR de la cuenta, no una entrada. Puerta general:
      ficha "Competidor" con foto, se coteja la cara y se confirma. Entrada en calor: el
      mismo QR; pasa solo si la línea "Entrada en calor" dice Sí (compite hoy, entrena a
      alguien que compite hoy o no tiene día en la grilla). Si dice No, "No pasa".
    - **QR de entrenador** (`coach`): la entrada de entrenador emite dos QR
      (`coachTicketCredentials`): Espectador para la puerta general y ENTRENADOR para la
      entrada en calor. Sin foto: se coteja el nombre del titular, aunque la haya comprado
      otra persona. Pasa a calor por la credencial (`credential_scopes` incluye
      `athletes_coaches`), no por a quién entrena.
    - **QR de espectador** (`spectator`): entrada general. Puerta general: se coteja el
      nombre y se confirma. Entrada en calor: la ficha dice No; "No pasa" y se la deriva a
      la puerta general. Si igual se confirma, el servidor la rechaza (`wrong_zone`, ámbar).
  - Después uno por acción: escanear y confirmar, código dictado, cuando algo no coincide
    (ahora con un código que no existe: `not_found`), sin señal (grabado en la puerta
    general).
- Los capítulos por tipo pasan por las dos zonas: cada parte se graba en su navegador, con
  su cámara falsa, y `joinCaptures` las une. La story `Demo/PuestoSeguridad` tiene
  `Puesto` (entrada en calor) y `PuestoPuertaGeneral`.
- El mock del grabador responde como `POST /api/tickets/checkin/station`: el preview
  identifica sin mirar la zona de una entrada; la confirmación aplica `credential_scopes` y,
  para un competidor en calor, `warmup.allowed` (PLU16 → `wrong_zone`).
- "Qué significa cada color" con el sonido real de cada resultado, y "Cómo se ven las
  credenciales" con los tres QR lado a lado: captura, qué abre y qué mirar (personas
  ficticias; el retrato del video es una silueta, no una foto).
- Regrabar: `npx storybook dev -p 6007` y `node scripts/record-station-tutorial.mjs`
  (`--only=athlete,coach,spectator,scan,manual,reject,offline,credentials`). Los helpers
  comunes con el grabador de la puerta quedaron en `scripts/lib/tutorialRecorder.mjs`.
- Ojo: en la puerta general la ficha también muestra la línea "Entrada en calor" (el
  servidor la manda siempre). Para una entrada general dice No en rojo aunque ahí sí pasa;
  el tutorial lo aclara ("en la puerta general no cuenta").
- Con la ficha abierta, el escáner queda en `paused` (cámara prendida, sin leer): el mismo
  QR sigue retenido y no reabre la ficha al confirmar.

### 6. "No pasa" en la auditoría

- `mode: 'deny'` en `POST /api/tickets/checkin/station`: identifica igual que el preview y
  guarda en `checkin_scan_events` `outcome: 'denied_by_staff'`, `evidence: 'operator'`. No
  toca el ingreso. El puesto lo manda al tocar "No pasa" (o Esc), sin esperar la respuesta.
- Sin señal no se reporta. El cierre solo de la ficha a los 45 s tampoco.
- Migración `20280108100000_scan_events_denied_by_staff.sql`: amplía el check. **Sin
  aplicar en la hosteada.** Mientras no esté, el insert falla y el recorder lo loguea sin
  cortar nada.
- El informe de escaneos lo muestra como "Seguridad no lo dejó pasar". El resumen del
  command center no lo cuenta en ningún grupo salvo el total.

### 7. Entrada en calor sin señal

- Decisión del usuario: la lista del teléfono decide, como en la puerta general.
- Migración `20280107100000_checkin_allowlist_warmup.sql` (**sin aplicar**): cada
  inscripción de la lista trae `warmup: { competesDay, coachingDays, checkedInAt }`, y la
  revisión de la lista cuenta los vínculos de entrenador.
- `offlineWarmupAccess` aplica la regla de `registration_warmup_access` con el día de
  Argentina. "Ya ingresó" en la entrada en calor mira su propia ventana (`warmup:`), no la
  puerta general.
- Con una lista sin el dato (servidor anterior) sigue pidiendo conexión (`needs_online`).
- Al sincronizar, `staff_check_in_registration` vuelve a aplicar la regla en el servidor.
- `ALLOWLIST_SHAPE_REVISION` pasó a `…-warmup1`, para que los teléfonos bajen la lista nueva.

## Pendiente

- Aplicar `20280107100000` y `20280108100000` en la hosteada al mergear (orden: migración
  antes que el deploy del código).
- Llevar la confirmación al escáner del panel admin, si el usuario la quiere ahí.
- Decidir si el preview del puesto rechaza directo una entrada que no abre la zona (hoy solo
  lo hace con la credencial de atleta; con señal, la entrada abre la ficha con "Entrada en
  calor: No" y el `wrong_zone` llega al confirmar, mientras que sin señal la lista la
  rechaza sin ficha). Y si la línea "Entrada en calor" se oculta fuera de esa zona. Si
  cambia, regrabar `coach` y `spectator`.
- Probarlo en un iPhone y un Android reales en la puerta, con luz de estadio.
