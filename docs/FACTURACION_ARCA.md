# Factura electrónica (ARCA) — diseño para después del Pitbull Classic

Estado (07/12/2026): **sin implementar.** Hoy el mail de compra aclara "Este
comprobante no es una factura electrónica AFIP" y la facturación se hace por
fuera del sistema. Este documento fija qué tiene que definir el contador y
cómo se integraría, para implementarlo cuando esté el certificado.

> No es asesoramiento legal ni contable. Las reglas fiscales (tipo de
> comprobante, IVA, montos a partir de los que se identifica al comprador)
> cambian y las confirma el contador.

---

## 1. Lo que define el contador (bloquea la implementación)

| Definición | Por qué la necesita el sistema |
|---|---|
| **CUIT emisor** y razón social | Va en cada comprobante y en el certificado |
| **Condición frente al IVA** (monotributo o responsable inscripto) | Decide el tipo de comprobante: en general **C** para monotributo, **B** a consumidor final para responsable inscripto |
| **Punto de venta** habilitado para *web services* | Numeración propia del sistema, separada de la manual |
| **Si el precio publicado incluye IVA** y con qué alícuota | Desglose del comprobante tipo B |
| **Qué se factura**: entradas, inscripciones, afiliaciones | Cada concepto puede tener tratamiento distinto |
| **Monto desde el que hay que identificar al comprador** (DNI/CUIT) | El checkout lo pide solo cuando corresponde |
| **Quién emite** cuando cobra una cuenta de Mercado Pago vinculada de un organizador | El emisor puede no ser PLU |
| **Certificado digital** de ARCA para el servicio de facturación | Lo genera quien tiene la clave fiscal; nunca va al repo |

## 2. Cómo se integraría

- **Servicios de ARCA:** autenticación (WSAA) con el certificado y emisión con
  el servicio de factura electrónica (WSFEv1), que devuelve el **CAE** y su
  vencimiento.
- **Cuándo se emite:** después de que el pago queda **aprobado** por el webhook
  o la revalidación con Mercado Pago, nunca desde el frontend. La emisión
  corre en un job aparte: **una factura caída no frena la entrada** del
  comprador.
- **Una factura por orden, una sola vez:** tabla `invoices` con `order_id`
  único, tipo, punto de venta, número, CAE, vencimiento del CAE, estado
  (`pendiente`, `emitida`, `fallida`) e intentos. Antes de reintentar se
  consulta el último número autorizado en ARCA para no duplicar si la
  respuesta se perdió.
- **Devoluciones:** un reembolso de Mercado Pago genera una **nota de
  crédito** asociada a la factura, no un borrado.
- **Al comprador:** PDF de la factura con los datos y el código QR que exige
  ARCA, enlazado desde el mail y desde "Mis compras". El comprobante actual de
  la compra se mantiene.
- **Panel:** columna de estado de facturación en Cobros, reintento manual de
  las fallidas y exportación mensual para el contador.
- **Entornos:** homologación de ARCA en preview y local; producción solo con
  el certificado real, igual que las claves de firma de entradas.

## 3. Otros puntos legales para revisar con un abogado

- **Defensa del consumidor (Ley 24.240):** precio final visible antes de
  pagar, condiciones de la entrada y política de cancelación por escrito.
  Confirmar si el **botón de arrepentimiento** aplica a entradas con fecha
  determinada.
- **Datos personales (Ley 25.326):** el DNI de inscriptos y titulares. Hoy el
  PDF de la entrada no lo lleva y la descarga del padrón queda registrada.
- **Reventa:** las entradas son nominativas y se validan en la puerta; si se
  quiere prohibir la reventa, que quede en las condiciones de compra.
