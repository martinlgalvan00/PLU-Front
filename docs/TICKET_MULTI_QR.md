# Entradas con varios QRs — pase de 1 día a elección

Arquitectura y reglas de las entradas que emiten **más de un QR por compra**,
en particular el pase **"Entrenador 1 día"**: se paga una vez, vale **un solo
día a elección** (día 1 o día 2) y emite **dos QRs**: Espectador (tribuna) y
ENTRENADOR (entrada en calor).

Migraciones: `20261107100000_ticket_credential_classes` (credenciales),
`20271110120000_ticket_first_entry_day` (día trabado en la puerta),
`20271201100000_ticket_chosen_day` (cambio de día desde el perfil) y
`20271203100000_ticket_bundle_shares_entry_day` (el día es del juego, no del QR).

## Regla

> Dos QRs de una misma compra son **una entrada**. El primer ingreso de
> **cualquiera** de los dos fija el día de **los dos**.

- Ese día, el otro QR sigue vigente y entra **una vez** en su puesto.
- Al día siguiente **no entra ninguno**, aunque uno nunca se haya escaneado.
- Elegir o cambiar el día desde "Mis entradas" mueve **los dos**.
- Un QR escaneado dos veces el mismo día se rechaza ("ya fue utilizada"): es
  la protección contra pasarle el QR a otra persona.

El escenario que esto cierra: el sábado se escanea sólo el QR de espectador;
el de entrenador, "sin usar", entraba el domingo. Una entrada de un día
terminaba valiendo dos.

## Modelo

| Concepto | Dónde vive |
| --- | --- |
| Qué credenciales emite un tipo | `ticket_type_credentials` (label + zonas) |
| Una credencial = un QR | una fila de `tickets` (`qr_token`, `gate_code`, `credential_label`, `credential_scopes`) |
| El juego (la compra de una persona) | `tickets.bundle_id`, mismo valor en todas las credenciales |
| Cuál cuenta para cupo y precio | `tickets.is_primary_credential` |
| Día elegido por el comprador | `tickets.chosen_event_day_id` (igual en todo el juego) |
| Día trabado en la puerta | `tickets.access_activated_at` (igual en todo el juego) |
| Foto de vigencia (billetera y pre-chequeo de Node) | `tickets.valid_from` / `valid_until` |
| Un ingreso | `check_ins` — único por credencial y `access_window_key` (`event_day:YYYY-MM-DD`) |

El juego se identifica por `bundle_id` **y** `ticket_type_id`. Una fila sin
`bundle_id` es su propio juego (entradas de un solo QR).

## Estados del juego

```mermaid
stateDiagram-v2
    [*] --> Emitido: pago acreditado\n(N filas, mismo bundle_id)
    Emitido --> DiaElegido: buyer_change_ticket_day\n(mueve todo el juego)
    DiaElegido --> DiaElegido: cambio de día\n(hasta 7 días antes)
    Emitido --> Trabado: 1.er ingreso de cualquier QR\n(cualquier jornada del tipo)
    DiaElegido --> Trabado: 1.er ingreso de cualquier QR\n(sólo el día elegido)
    Trabado --> Trabado: otro QR del juego entra ese día\n(una vez por QR)
    Trabado --> Vencido: 00:00 del día siguiente\n(Argentina)
    Vencido --> [*]
```

## Escaneo en la puerta

```mermaid
sequenceDiagram
    autonumber
    participant S as Seguridad
    participant N as API (Node)
    participant DB as Postgres
    S->>N: POST /checkin/preview (QR o código)
    N->>DB: get_ticket_by_qr_token
    DB-->>N: credencial + vigencia del JUEGO + bundle (día fijado, otro QR)
    N-->>S: tarjeta: "Misma entrada · 2 QRs"
    S->>N: POST /checkin/:qrToken
    N->>N: pre-chequeo con la foto (valid_from/until)
    N->>DB: staff_check_in_ticket
    DB->>DB: lock_ticket_bundle (bloquea el juego en orden de id)
    DB->>DB: resolve_ticket_type_access_window (día del juego)
    alt primer ingreso del juego
        DB->>DB: lock_ticket_bundle_entry_day (foto en TODAS las credenciales)
    end
    DB->>DB: insert check_ins (único por QR y día)
    DB-->>N: ingreso + auditoría (bundleId, lockedCredentials)
```

Dos puestos que escanean los dos QRs en el mismo instante no se trancan: el
juego se bloquea siempre en el mismo orden, el segundo espera al primero y
encuentra el día ya fijado.

El escáner offline no decide estos pases: `ticketRequiresLiveDoor` exige red
para `first_entry_day`, porque el otro QR del juego puede haber entrado en otro
puesto.

## Invariantes y dónde se garantizan

| Invariante | Garantía |
| --- | --- |
| La puerta resuelve el día del juego, no el de la fila | `resolve_ticket_type_access_window` lee `ticket_bundle_entry_day` (mínimo `access_activated_at` y día elegido del juego) |
| Fijar el día escribe la foto de todo el juego | `lock_ticket_bundle_entry_day`, llamado por las dos RPC de ingreso |
| Un UPDATE suelto sobre una credencial no separa el juego | trigger `tickets_bundle_entry_day_sync` (red de seguridad para funciones nuevas, snippets o el editor SQL) |
| No se emite una credencial suelta de un tipo con varias | trigger `tickets_bundle_required` (`PLU01`) |
| El cambio de día no separa el juego ni mueve uno ya usado | `buyer_change_ticket_day` |
| La excepción de acceso de staff abre (y cierra) el juego entero | `staff_set_ticket_access_override` |
| No quedan juegos desparejos al migrar | backfill + verificación al final de la migración |

Las vías que cambian el **estado de pago** (aprobar, cancelar, volver a
aceptar, vencer reservas) ya operan sobre la orden completa, así que nunca
separan un juego.

La excepción de acceso de staff (`staff_set_ticket_access_override`) también
es por juego: "sólo para esta entrada" son sus N QRs. Habilitar sólo el de
espectador dejaba al entrenador entrando a la tribuna y rebotando en la entrada
en calor.

## Trazabilidad

- **Puerta**: al escanear cualquier QR del juego, la tarjeta muestra el otro
  QR (si ya ingresó, a qué hora y por qué puesto), el día fijado y con qué QR
  se fijó. Antes del primer ingreso avisa "Este ingreso fija el día de los 2
  QRs". Es lo que explica un "vencido" en un QR que nunca se escaneó.
- **Privacidad**: el detalle del juego viaja sólo en `/checkin/preview`
  (staff). La verificación pública `/verify/:qrToken` lo quita
  (`publicVerifiedTicket`).
- **Auditoría**: `ticket.checked_in` / `ticket.checked_in_override` guardan
  `bundleId` y `lockedCredentials` (cuántas credenciales fijó ese ingreso);
  `ticket.day_changed` guarda `bundleId` y cuántas credenciales movió.
- **Mis entradas**: la billetera agrupa por `bundle_id` y dice una vez, para
  el juego, qué día vale (`describeBuyerBundle` → `TicketBundleSummary`):
  "a elegir", "elegido", "fijado hoy" (con qué QR ya entró y cuál sigue
  válido) o "ya pasó". Las jornadas de un pase de 1 día se leen como
  alternativas ("Día 1 o Día 2") y, fijado el día, sólo queda ese.
- **Usada ≠ día fijado**: cada credencial trae sus propios ingresos
  (`check_ins` en el select de la billetera → `checked_in_at`). "Ya
  ingresaste" (QR oculto) es sólo para la que entró; la otra sigue con el QR a
  la vista hasta medianoche y recién ahí pasa a "Credencial vencida"
  (`holderCredentialState`). Antes, el día fijado por el par escondía el QR de
  entrenador justo el día que tenía que mostrarlo.

## Escenarios cubiertos

`supabase/tests/ticket_bundle_entry_day_flow.sql` (contra las RPC reales):

| # | Escenario | Resultado |
| --- | --- | --- |
| 1 | Se escanea sólo el espectador | el QR de entrenador queda con el día fijado (foto incluida); otra persona de la misma orden no se toca |
| 2 | Ese día se escanea el entrenador | vigente, entra |
| 3 | Se re-escanea el mismo QR | rechazado (`PLU06`) |
| 4 | Al día siguiente | los dos vencidos |
| 5 | Espectador usado ayer, entrenador nunca escaneado, foto sin trabar | rechazado hoy (`PLU15`): la puerta lee el juego |
| 6 | Cambio de día desde el QR de entrenador | se mueven los 2 |
| 7 | Cambio de día con un QR ya usado | rechazado |
| 8 | Preview del QR de entrenador | trae el juego: 2 QRs, día fijado, primer ingreso, cuál es el actual |
| 9 | UPDATE directo sobre una credencial | la otra la sigue |
| 10 | Emitir una credencial de entrenador sin `bundle_id` | rechazado (`PLU01`) |
| 11 | Excepción de acceso sobre un QR | se abre y se cierra en los 2 |

`e2e/ticket-bundle-entry-day.spec.js` (compra por la RPC del sitio, puerta
real y pantalla del comprador):

- se escanea sólo el espectador → el QR de entrenador queda fijado hoy, la
  puerta lo explica y ese día entra en la entrada en calor;
- con sólo el espectador escaneado, el comprador sigue viendo vivo el QR de
  ENTRENADOR y el resumen "Día fijado: hoy";
- el espectador entró ayer → hoy el QR de entrenador nunca escaneado se
  rechaza, la puerta dice con cuál se fijó el día y el comprador ve el juego
  vencido.

Además: dos escaneos simultáneos de los dos QRs (probado a mano en la base
local), `tests/ticketBundle.test.jsx` (tarjeta de la puerta) y
`tests/api.ticketCheckinPreview.test.js` (el juego va a la puerta y no a la
verificación pública).

## Puesta en producción

Aplicar en orden en la base real: `20271201100000_ticket_chosen_day` y
`20271203100000_ticket_bundle_shares_entry_day`. La segunda alinea sola los
juegos que hubieran quedado desparejos e informa cuántos tocó; si al terminar
queda alguno, la migración falla y no se aplica.
