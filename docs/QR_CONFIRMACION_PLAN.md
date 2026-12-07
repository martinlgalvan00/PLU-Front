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

## Pendiente

- Registrar "No pasa" en la auditoría. Necesita ampliar el check de outcomes de
  `scan_events`, es decir, una migración.
- Llevar la confirmación al escáner del panel admin, si el usuario la quiere ahí.
- Probarlo en un iPhone y un Android reales en la puerta, con luz de estadio.
