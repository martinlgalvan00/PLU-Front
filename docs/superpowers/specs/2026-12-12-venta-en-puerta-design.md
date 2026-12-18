# Venta en puerta — diseño corto (12/12/2026)

## Por qué

En la puerta del Pitbull (12 y 13/12) llega gente que pagó por transferencia y no tiene entrada.
Hoy la venta manual pide permiso de Finanzas y, en transferencia, son dos pasos: primero se carga la
orden, que queda pendiente, y después alguien la aprueba. Además, el puesto de seguridad no tiene
forma de cargar una venta. La fila se traba.

## Objetivo

En la puerta, con un solo toque, que alguien de seguridad o de administración:

1. vea el comprobante;
2. cargue nombre, DNI y mail;
3. deje la entrada habilitada en el acto.

El QR aparece en pantalla y llega por mail. Va a `main` hoy.

## No objetivos (para después del torneo)

- Que la persona cargue sus datos desde su propio celular (autocarga, opción B).
- Cola en vivo de pedidos de autocarga.
- Rediseño del resto del puesto.

## Anti-objetivos

- Que algo de esto rompa el escaneo, el check-in o el checkout público, que están en uso ahora.
- Migraciones de base el día del torneo.

## Enfoques

- **A. Venta en puerta de un solo paso:** elegida para hoy.
- **B. Autocarga desde el celular:** después del torneo. Necesita una vía pública que se saltee el
  corte de 72 h de transferencias y una cola en tiempo real.
- **C. A ahora y B después:** es lo que eligió el usuario.

## Diseño

**Quién puede vender**

- Todas las cuentas de seguridad del evento, incluidos el puesto (`seguridad_plu_arg`) y
  `coordinador_seguridad`.
- También Finanzas y Administración, como hoy.
- Pedido explícito del usuario el 12/12. Revierte para este caso el "nada de plata" del coordinador
  decidido el 10/12.

**Servidor**

- La venta manual acepta, además de `admin.payments.approve`, a quien tenga `admin.checkin.execute`
  o `admin.tickets.enable` sobre ese evento, siempre con alcance por evento.
- La puerta tiene un modo nuevo, "transferencia verificada en puerta". El servidor crea la orden,
  guarda el comprobante y la aprueba en el mismo circuito que el efectivo.
- Salen el mail de confirmación de siempre (`sendTicketConfirmation`) y la auditoría con el actor.
- Precio, cupo y medios habilitados los sigue decidiendo el servidor.
- La venta manual en efectivo también queda disponible para seguridad.
- No se cambian roles en la base. La habilitación se resuelve en el código de la ruta, sin tocar
  la matriz de permisos.

**Interfaz**

- Botón "Venta en puerta" en el puesto de seguridad y en el panel (Evento → Venta y Seguridad).
- Hoja pensada para el celular, de una sola pantalla:
  1. Tipo de entrada, que se preelige si hay uno solo.
  2. Nombre, DNI y mail. El comprador es la misma persona.
  3. Medio de pago: transferencia (por defecto) o efectivo.
  4. Comprobante: foto con la cámara o archivo. Obligatorio en transferencia.
  5. Botón grande "Habilitar entrada".
- Al terminar se ven el QR, el código de puerta y "Enviamos la entrada a …", con un botón
  "Otra venta" que deja tipo y medio listos.
- Si se cae la conexión a mitad de la carga, el reintento no duplica la venta (misma clave
  idempotente que hoy).
- Estilo: tokens de PLU, tema claro y oscuro, objetivos táctiles de 44 px o más, foco visible y
  errores junto a cada campo.

## Queda a criterio de quien lo construye

- Si el comprobante se sube antes o después de crear la orden, siempre que el resultado para el
  usuario sea un solo toque y que una falla del archivo no deje plata cobrada sin entrada.
- La forma exacta del payload y los nombres de los textos de i18n.

## Verificación

- Tests de la ruta:
  - Seguridad puede vender en su evento y no en otro.
  - Sin comprobante, la transferencia no se aprueba.
  - El efectivo funciona como hoy.
  - Una cuenta sin permisos de puerta recibe 403.
- Test de la hoja: carga, error y venta lista.
- `npm run lint`, `npm test` y `npm run build`.
- QA visual en el celular y en el escritorio, en claro y en oscuro.
- PR a `main` (y después llevar el cambio a `dev`). El merge a `main` se hace con el OK del usuario
  en el momento, porque despliega en plena puerta.
