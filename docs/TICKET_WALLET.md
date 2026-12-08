# Entradas en el teléfono: PDF y Wallet

## Qué hay

| Canal | Estado | Dónde |
|---|---|---|
| PDF A4 por entrada (para reenviar o imprimir) | Activo | `TicketPdfSheet.jsx`, `ticketPdfService.js` |
| Google Wallet | Hecho, **apagado** hasta cargar credenciales | `server/modules/wallet/googleWallet.js`, `GoogleWalletButton.jsx` |
| Apple Wallet | Sin hacer: hace falta la cuenta de Apple Developer | — |

El PDF, la pantalla y Wallet muestran **el mismo texto de QR** (`ticketQrText` y
`buildCredentialUrl` en el cliente, `ticketWalletQrText` en el servidor). La
puerta valida igual, venga de donde venga. Ningún canal lleva el DNI.

## La hoja PDF

- Portada con la foto del evento (como fondo con `cover`: html2canvas ignora
  `object-fit` en `<img>`), emblema PLU, sello "Entrada oficial" y título que
  baja de tamaño hasta 3 renglones (`pdfTitleSize`).
- Grilla de acceso en tipografía grande: tipo de acceso, jornada y zonas que
  habilita. Solo los datos que trae la entrada: no se inventan horarios.
- Fecha y sede, titular.
- Troquel con una banda de microtexto (`pdfSecurityLine`) que repite evento y
  código. Dificulta la fotocopia prolija, pero **no reemplaza la validación** de la
  puerta.
- Talón con el QR estampado como vectores (`drawQrVector`), el código para
  dictar y las reglas.

Restricciones de html2canvas: sin `color-mix`, `mask`, `filter` ni
`mix-blend-mode`.

## Google Wallet

1. En [Google Pay & Wallet Console](https://pay.google.com/business/console),
   crear el emisor (gratis) y anotar el **Issuer ID** numérico.
2. En Google Cloud, habilitar la *Google Wallet API*, crear una cuenta de
   servicio y una clave JSON. En la consola de Wallet, dar acceso a esa cuenta
   de servicio.
3. Cargar en Vercel (Production y Preview):
   - `GOOGLE_WALLET_ISSUER_ID`: el id numérico.
   - `GOOGLE_WALLET_SERVICE_ACCOUNT`: el JSON de la clave en una línea.
4. Probar con una cuenta de prueba de la consola: mientras el emisor no esté
   aprobado, solo las cuentas de prueba pueden guardar pases.
5. Pedir la aprobación de publicación en la consola.

Cómo funciona:
- `GET /api/tickets/wallet/config` devuelve `{ google: boolean }`. Sin
  configuración, el botón no aparece.
- `GET /api/tickets/mine/:ticketId/wallet/google` (cookie de la cuenta) aplica
  la misma regla que `/mine`: solo el comprador, con la orden acreditada y el QR
  vivo. El asistente vinculado por DNI tiene el QR bloqueado y no recibe pase.
  Devuelve una URL `https://pay.google.com/gp/v/save/<jwt>` firmada con RS256
  usando `node:crypto`, sin librerías nuevas.
- La clase es una por evento (`<issuer>.plu-<slug>`) y el objeto uno por
  entrada (`<issuer>.ticket-<id>`). Volver a guardar actualiza el pase.

Antes de publicar: Google exige usar el **botón oficial** "Add to Google
Wallet" (sus guías de marca). Hoy el botón es uno propio del sistema
(`btn btn--outline` con ícono). Hay que reemplazarlo por el asset oficial antes
de pedir la aprobación.

Limitación: un pase ya guardado no se entera si la entrada se anula, porque no
hay llamadas a la API de Google desde el servidor. La puerta lo rechaza igual,
porque valida en el momento. Si hiciera falta, el siguiente paso es un `PATCH`
del objeto a `state: 'INACTIVE'` al anular.

## Apple Wallet (pendiente)

Necesita:
- Apple Developer Program (USD 99/año).
- Un *Pass Type ID* y su certificado (.p12), más el certificado WWDR de Apple.
- Firmar el `.pkpass` (manifest + firma PKCS#7 detached). `node:crypto` no
  firma PKCS#7, así que hay que sumar una dependencia (`node-forge`) o
  `openssl` en el build.

Se puede reutilizar la misma ruta (`/mine/:ticketId/wallet/apple`) y el mismo
texto de QR.
