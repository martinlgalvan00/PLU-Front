# SPEC — Reel de venta "Sacá tu entrada desde el celu" (Pitbull Classic 2026)

GOAL:    quien no tiene entrada ve que se compra en el celu en pocos toques, que se paga por
         transferencia o en efectivo y que el QR lo hace entrar; termina sabiendo el precio y dónde comprar.
OUTPUT:  HyperFrames, 1080 × 1920, 30 fps. Instagram Reels / historias / WhatsApp.
TIME:    ~29,5 s × 30 = ~885 cuadros. Sin voz ni música (decisión: salir el 11/12 sin esperar una
         toma); la banda son toques suaves y los dos sonidos reales del puesto.

LOOK:    el mismo de video/entrada-flujo (la app tal cual):
         - Cliente: obsidiana con una luz arriba a la izquierda
           radial-gradient(110% 60% at 0% 0%, #101e30 0%, #05070a 64%). Tinta #f5faff, secundario
           #a8b7c8. Acento único celeste #75bfea (kicker, regla 40×3, precio del cierre).
         - Seguridad (sólo la toma de la puerta): papel hielo, tinta #101e30, acento #194f91; verde
           #217a45 sólo en la palabra "entrás".
         Titulares Barlow Condensed 700 mayúscula 96 px (cierre 150), line-height .94. Kicker Poppins
         600 28 px tracking .16em. Bajada Poppins 500 30 px.
OBJECTS: el teléfono con capturas reales 780×1688 (Storybook Demo/ReelVenta con los tipos y precios
         publicados en /entradas el 10/12; compradora ficticia Lucía Ferraro) a 0,86 → 671×1452,
         marco #0b0f14 15 px, radio 64. El dedo: círculo 64 px en la posición real del toque.
MOTION:  entrar power3.out 14 f; cámara power2.inOut 15–21 f; titulares por máscara palabra a palabra
         (stagger 3 f), quietos después; una jugada de cámara por toma.
SHOTS:
  01 hook       0–2,0     /entradas del Pitbull (nombre, 12–13 Dic, "Desde $17.000"); cuadro 0 con
                          "SACÁ TU ENTRADA DESDE EL CELU" ya puesto (miniatura). Toque en Comprar.
  02 elegir     2,0–4,6   lista de entradas; toque en + (1 día) y Continuar. "ELEGÍS TU ENTRADA" ·
                          1 día $17.000 · 2 días $24.000.
  03 pago       4,6–7,15  "Cómo pagás": transferencia o efectivo en la sede. Toque en Reservar.
  04 transferir 7,15–13,2 alias maximal.plu → toque en el comprobante → enviado.
                          "TRANSFERÍS Y MANDÁS EL COMPROBANTE" → "TE HABILITAMOS EL QR".
  05 qr         13,2–19,5 Mis entradas: el pase con QR (La Troupé, Banfield) → Mostrar en la puerta →
                          pase de puerta; el QR crece hasta llenar el cuadro (corte a la puerta).
  06 puerta     19,5–25,5 puesto de Seguridad: azul (nota plana) → Confirmar → verde (tres notas).
  07 cierre     25,5–29,5 "SACÁ TU ENTRADA" · Desde $17.000 · powerliftingunited.ar/entradas ·
                          transferencia o efectivo · cupo limitado · PLU × Pitbull.
BANNED:  pantalla partida y cara de relleno; textos internos de Seguridad ("leer no es entrar",
         zonas, re-uso); vacío oscuro con cosas chicas; glow/partículas; todo centrado; fade+subida;
         texto que se mueve mientras se lee; logo en una esquina; titular de la cuenta bancaria en
         cuadro; datos de story que no sean del Pitbull (sede de ejemplo); números de cupo que
         envejecen ("quedan 61").
QA:      0 s (miniatura: titular + Pitbull + precio), 3,5 s (precio 1 día), 6 s (dos medios),
         9 s (alias), 12,5 s (comprobante enviado), 15 s (QR y sede), 18,5 s (pase de puerta),
         22 s (azul), 24,5 s (verde), 28 s (cierre legible). Ningún texto fuera de 168–1330 px.
