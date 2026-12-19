# Seguridad: «Aprobar QRs» (diseño corto, 12/12/2026)

## Por qué

En el Pitbull, 74 personas tienen la entrada «Sin pagar», repartidas en 61 órdenes. El puesto las ve en rojo y no puede hacer nada: «Del celular» solo lista las transferencias con comprobante (5). Las 31 de efectivo «en el lugar» y las 25 transferencias sin comprobante terminan en un pedido por WhatsApp a administración. Tampoco hay forma de reenviar el QR ni de corregir un mail mal tipeado (`carsoso` en vez de `cardoso`) desde Seguridad.

Pedido del usuario: «Necesito que tengamos en seguridad una sección para aprobar los QRs y que se puedan enviar por mail».

## Qué

«Del celular» pasa a llamarse **Aprobar QRs**: el mismo botón y la misma hoja, en el puesto, en Seguridad y en Check-in.

- **Pestañas:** Con comprobante · Efectivo · Sin comprobante, cada una con su número.
- **Buscador:** DNI completo, nombre, código de compra o código de entrada (`TCK-…`, el que muestra la tarjeta «Sin pagar» del puesto). Buscando también aparecen las compras **ya aprobadas** del evento.
- **Acciones según el caso:**
  - Con comprobante: ver la foto, **Aprobar y enviar QR**. «No coincide» la aparta, como hoy.
  - Efectivo: **Cobré $X · aprobar**.
  - Sin comprobante: foto opcional y **Aprobar y enviar QR**. Sin foto se aprueba con el motivo «Aprobado en la puerta: transferencia vista en el celular, sin foto del comprobante.», que queda auditado. El usuario decidió el 12/12 que la foto sea opcional en la venta en puerta; acá se aplica el mismo criterio.
  - Aprobada: **Reenviar QR** y **Corregir mail**, que guarda el mail y reenvía.
- **Privacidad:** el puesto es compartido. La lista no lleva DNI completo, mail ni QR. Del mail se muestra una pista enmascarada (`pa•••@outlook.com.ar`) para confirmarlo con la persona.

## Reglas (servidor)

- Mismo guard que la venta en puerta (`doorSaleGuard`) y el mismo alcance que la fila (`assertDoorQueueAccess`): solo el evento de la cuenta.
- Aprobar: solo órdenes `manual` y `pendiente` de ese evento, por transferencia o efectivo. Usa `repo.approve`, la misma aprobación que Cobros.
- Reenviar y corregir mail: solo órdenes `aprobado` del evento. Reenviar usa `sendTicketConfirmation(..., { resend: true })` y corregir usa `repo.changeBuyerEmail` (#276).
- La aprobación y el reenvío quedan en el log con el actor; el motivo sin foto, además, queda en la RPC.
- Sin migraciones.

## Enfoques

- **A. Extender «Del celular» (elegido):** reusa la hoja, el permiso y los tests que ya están en producción.
- B. Una página nueva en Seguridad: duplica permisos, navegación y estilos.
- C. Que el puesto use las rutas de Cobros: abriría la aprobación de cualquier orden y Cobros entero a la cuenta compartida.

## Verificación

- Tests de rutas: listado por tipo y búsqueda; aprobación de efectivo; transferencia sin foto (motivo) y con foto; reenvío; corrección de mail; otro evento → 403; orden de otro evento o en otro estado → 409.
- Tests de la hoja: pestañas, acciones por tipo y aprobadas al buscar.
- `npm run lint`, `npm run test:unit`, `npm run build`; Storybook en el CI.
- QA visual a 390 y 1280 px, en claro y en oscuro.
