# SPEC — Reel "Flujo de la entrada" (guion A: de punta a punta)

GOAL:    quien lo ve entiende que leer el QR no deja pasar a nadie: entra cuando Seguridad coteja y
         confirma, y que cada estado tiene un color y un sonido propios.
OUTPUT:  HyperFrames, 1080 × 1920, 30 fps. Pieza B-roll: después se intercala con la toma de la cara
         del usuario (cortes naturales en 4,5 · 14 · 28 · 44,5 s).
TIME:    ~54 s × 30 = ~1620 cuadros. Sin música por ahora (HeyGen sin sesión); la banda son los
         sonidos reales del puesto, cada uno en el cuadro en que la app lo dispara.

LOOK:    dos mundos, como la app:
         - Cliente: obsidiana, una sola luz arriba a la izquierda
           radial-gradient(110% 60% at 0% 0%, #101e30 0%, #05070a 64%). Tinta #f5faff, secundario
           #a8b7c8, reglas rgba(220,231,240,.12). Acento único celeste #75bfea (kicker + regla 40×3).
         - Seguridad: papel hielo #f5faff con luz radial(110% 60% at 0% 0%, #ffffff 0%, #e6eef6 70%),
           tinta midnight #101e30, secundario #52667d, acento azul nacional #194f91.
         Titulares Barlow Condensed 700, mayúscula, 104 px, line-height .94, tracking 0. Kicker
         Poppins 600 26 px, tracking .16em, mayúscula. Bajada Poppins 500 34 px, máx. 26 caracteres
         por línea. El color de cada estado (azul, verde, rojo, ámbar, verde punteado) sólo en la
         palabra del estado: es el único acento en las tomas de estados.
OBJECTS: el teléfono: capturas reales 780×1688 (Storybook + Playwright, datos ficticios: Lucía
         Ferraro, Martina Rivas) a escala 0,86 → pantalla 671×1452, marco #0b0f14 de 15 px, radio 64,
         filo 1 px rgba(220,231,240,.18), sombra 0 40 80 rgba(0,0,0,.5) (oscuro) /
         0 30 60 rgba(16,30,48,.18) (claro). Arranca en y 470, centrado; el pie sale de cuadro.
         El dedo: un círculo 64 px blanco 35 % con borde 3 px, en la posición real del toque
         (marks.json), 0,25 s antes y después.
MOTION:  entrar = power3.out 14 cuadros; mover cámara = power2.inOut 18–24 cuadros; salir =
         power2.in 8 cuadros. Titulares: se cortan palabra por palabra desde máscara (y 100 % → 0),
         stagger 3 cuadros; nunca fade + slide up. Un solo movimiento héroe por toma.
SHOTS:
  01 0–4,5     hook. Frame 0 ya muestra teléfono con el QR de Lucía y "¿QUÉ PASA CON TU QR EN LA
               PUERTA?". Empuje lento del teléfono 1 → 1,04.
  02 4,5–14    cliente. Beneficios (Por canjear / Canjeado) → toque "Mostrar en la puerta" → pase con
               código K7M-2QD → pase del atleta con anillo y hora en vivo ("una captura tiene la
               hora quieta"). Punch-in a la hora.
  03 14–15,5   corte por el QR: el QR del pase crece hasta llenar el cuadro y se vuelve el visor de
               la cámara de Seguridad; el mundo pasa a claro.
  04 15,5–22,5 puerta general: azul + nota plana ("LEER NO ES ENTRAR") → cotejá el nombre →
               Confirmar (dedo) → verde + tres notas ("ENTRÓ").
  05 22,5–28   identidad: atleta, punch-in a la foto: "LA CARA, LA DE LA FOTO".
  06 28–44,5   ¿Y si…? ya ingresó (rojo, zumbido) · otra zona (ámbar) · código XXX-XXX (misma
               ficha) · no es de este evento (rojo) · sin señal (verde punteado, dos notas).
  07 44,5–49,5 cada color, un sonido: cinco filas, cada una con su contorno de notas real
               (sube = pasa, plano = mirá, baja = esperá, grave = no) y su sonido.
  08 49,5–54   claim "LEER NO ES ENTRAR. ENTRA CUANDO SEGURIDAD CONFIRMA." + marcas PLU × Pitbull.
BANNED:  vacío oscuro con cosas chicas flotando; glow, partículas, orbes; gradientes violetas;
         todo centrado; todo entrando con fade + subida; texto que se mueve mientras se lee;
         tres cards en fila; logo en una esquina; pantallas dibujadas (sólo capturas reales);
         clicks o whooshes encima de los sonidos del puesto.
QA:      0 s (thumbnail: título + QR), 9 s (pase con código), 13 s (hora en vivo), 15 s (corte QR),
         18 s (ficha azul), 21 s (verde), 25 s (foto), 30/33/36/39/42 s (cada estado), 47 s
         (contornos), 52 s (claim). Ningún texto fuera de 168–1330 px; sonidos en el cuadro del
         cambio de color.
