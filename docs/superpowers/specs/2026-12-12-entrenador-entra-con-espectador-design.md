# Entrenador entra con su credencial Espectador — diseño

Fecha: 12/12/2026 (día 1 del Pitbull). Aprobado por el usuario en la conversación.
Rama: `feat/entrenador-entra-con-espectador` desde `origin/dev`. A `main` recién después del 13/12
(main congelado por el torneo).

## Intención

Una entrada de entrenador emite dos QR en un mismo juego (`bundle_id`): **Espectador**
(`gate_tickets`, puerta general) y **ENTRENADOR** (`athletes_coaches`, entrada en calor). El 12/12, en
la Puerta principal, dos entrenadores mostraron el QR de ENTRENADOR y el puesto los rechazó con
`wrong_zone` (PLU16). Uno ya había entrado con el Espectador; el otro quedó trabado: dos escaneos
rechazados y el Espectador nunca se escaneó.

Por la decisión del 09/12 ("un ingreso por persona", migración `20280115100000`), el juego es **una
persona**: quien muestra el QR de ENTRENADOR tiene derecho a la puerta general a través de su
Espectador. El rechazo frena la fila sin proteger nada.

**Éxito:** un entrenador que muestra cualquiera de sus dos QR en la puerta general entra en un solo
escaneo + confirmación, con o sin señal, y el conteo de la puerta sigue siendo una persona por juego.

## Objetivos

1. En la puerta general (`p_zone_scope = 'gate_tickets'`), escanear una credencial que no abre la general
   pero cuyo juego tiene una hermana que sí la abre → se acredita **la hermana**.
2. La ficha del puesto lo anticipa en ámbar: "Entrenador · entra con su credencial Espectador", con el
   nombre para cotejar, y "Confirmar ingreso" habilitado.
3. Mismo comportamiento sin señal (lista local + cola).
4. En "Mis entradas", la credencial que abre la puerta general va primero con la leyenda "Mostrá este en
   la puerta principal" cuando el juego tiene más de un QR.

## No objetivos

- No cambia la entrada en calor: allí sigue valiendo solo la credencial ENTRENADOR; el Espectador sigue
  dando `wrong_zone`.
- No cambia el ingreso forzado (`staff_force_check_in_ticket`) ni las inscripciones de competidores.
- No se fusionan los dos QR en uno ni se cambia la emisión de credenciales.
- Puestos sin zona asignada (`p_zone_scope` nulo) quedan como hoy.

## Anti-objetivos (fallaría aunque "funcione")

- Que un juego cuente dos personas en la puerta general (romper `20280115`).
- Que el Espectador ya usado hoy deje pasar a alguien con el ENTRENADOR por la general.
- Que una credencial sin hermana válida (otro tipo de entrada, otro juego) pase por la general.
- Que la regla viva solo en el cliente: la base sigue siendo la autoridad.

## Restricciones

- La autoridad es `public.staff_check_in_ticket` (definición vigente en `20280115100000`). El motor
  idempotente `staff_accredit` la llama, así que un solo cambio cubre los dos caminos.
- Migración nueva, aditiva, compatible con el código de `main` (misma firma, mismos códigos de error).
  Se aplica en la hosteada recién cuando se libere a main, después del torneo.
- Hermana = mismo `bundle_id` **y** mismo `ticket_type_id` (la misma regla que
  `plu_private.ticket_bundle_sibling_entry` y `siblingEntered` del preview).
- La hermana pasa por **todas** las validaciones normales (pago, vigencia, día del pase de 1 día, ya usada
  hoy). Si la hermana es rechazada, el error que vuelve es el de la hermana, con su etiqueta.
- Tokens de diseño, i18n y patrones existentes del puesto; sin dependencias nuevas.

## Enfoques considerados

1. **Dejar pasar vía la hermana (elegido).** La base redirige el ingreso a la credencial que abre la
   general; el puesto lo anticipa. Un escaneo, coherente con "una persona por juego". Toca SQL, preview,
   veredicto offline, ficha y billetera.
2. **Solo guiar.** El puesto dice "tiene credencial Espectador, pedile ese QR". Más simple, pero la
   persona igual tiene que buscar el otro QR: no resuelve la fila. Descartado por el usuario.
3. **Un solo QR por juego.** Cambia emisión, billetera, entrada en calor y credenciales ya emitidas en
   pleno uso. Desproporcionado.

## Diseño

### Base (migración nueva)

En `staff_check_in_ticket`, donde hoy levanta PLU16:

- Si `p_zone_scope = 'gate_tickets'`, la credencial escaneada no abre `gate_tickets`, tiene `bundle_id`,
  y existe una hermana (mismo `bundle_id` y `ticket_type_id`) que abre `gate_tickets` → el ingreso se
  procesa sobre la hermana: se bloquea, se valida y se registra el `check_in` sobre el `ticket_id` de la
  hermana, como si se hubiera escaneado su QR.
- El resultado suma `admittedVia: 'bundle_sibling'`, `scannedCredential` (etiqueta escaneada) y
  `credentialLabel` de la hermana. La auditoría registra ambos ids.
- Si no hay hermana que abra la general → PLU16 como hoy.
- Si hay varias, la de menor `sort_order` de `ticket_type_credentials` (o la primera por etiqueta).
- El evento de escaneo (`checkin_scan_events`) queda `checked_in` con `metadata.admittedVia`.

### Preview del puesto (con señal)

`stationPreviewVerdict` y la validación de zona del cliente (`checkinScanService`): ante "no abre esta
zona" en la puerta general, buscan la hermana que abre la general. Si existe:
- ya entró hoy → `already_used` "Ya ingresó con su credencial Espectador" (igual que hoy);
- si no → ficha lista para confirmar, con la marca "entra con su credencial Espectador".

### Sin señal

`offlineScanVerdict` + `offlineCheckinDb`: la lista ya trae `ticketsByBundle` con `credentialScopes`.
Misma regla; el ingreso local se marca en la entrada de la hermana (así un escaneo posterior del
Espectador dice "Ya usado"), y la cola sincroniza con el token escaneado: la base redirige igual.

### Ficha del puesto

Tono ámbar (no rojo): título "Entra con su credencial Espectador", subtítulo con la etiqueta escaneada
("Mostró: ENTRENADOR"), nombre para cotejar y botón "Confirmar ingreso". Sonido/feedback de "listo",
no de rechazo.

### "Mis entradas"

Con un juego de varias credenciales, la que abre `gate_tickets` se ordena primero y lleva la leyenda
"Mostrá este en la puerta principal". Las demás conservan "Abre: …".

## Pruebas

- Test SQL (como el de `20280115` en CI): ENTRENADOR en general sin ingreso previo → acredita al
  Espectador; con Espectador usado hoy → PLU06; en entrada en calor → sin cambio; sin hermana → PLU16;
  hermana de otro día en pase de 1 día → error de vigencia de la hermana.
- Unitarios: preview, veredicto offline, orden de la billetera.
- Story del resultado del puesto (light/dark, mobile) y story de la billetera.
- `npm run lint`, `npm test`, `npm run build`.

## Queda a criterio de quien implemente

- Nombre exacto de los campos nuevos del resultado y de las claves de i18n.
- Si la búsqueda de la hermana en SQL va en una función privada nueva o inline.
- Detalle visual de la ficha ámbar dentro de los tokens existentes.
