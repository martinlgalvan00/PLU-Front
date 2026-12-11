# SPEC — "Así funciona tu QR" (reel con cara, ~50 s, 9:16)

Reel explicativo para quien compró entrada o compite en el Pitbull Classic (12 y 13 dic, La Troupé,
Banfield). Hermano de `video/reel-venta` (31,5 s, sin cara, vende la entrada).

**Estructura v6 (10/12, el usuario: "es muy IA" → estilo creador de contenido):** su cara a
pantalla completa TODO el video, con un corte de zoom en cada frase (sin morfs ni ventanas). En los
pasos, la grabación real de la app aparece arriba como tarjeta vertical (x 190–890, y 96–1010, modo
`pop`, sin teléfono dibujado ni fondo) y se va antes del corte; la cara baja y se acerca para quedar
debajo. Sin títulos «PASO N», sin destellos ni empujes. Subtítulos grandes (68 px, 800, contorno
negro), de a 3 palabras, la palabra que se dice en amarillo, en y 1450. Guion en tono hablado.
Logos PLU × Pitbull arriba, chicos, al final de la despedida.

## Todo sale de `scripts/build.mjs` (BLOCKS)
`npm run build` escribe `index.html`, `compositions/*.html`, `guion/GUION.md` y
`guion/teleprompter.html`. No editar esos archivos a mano. Modos de bloque: `full` (cara entera),
`step` (paso a paso a pantalla completa), `card` (placa final) y `split` (pantalla partida del v2,
sin uso).

## Composición (1080×1920, 30 fps)
- **Bloque 1 (`full`):** la toma entera, degradé arriba, kicker 28 px celeste + título Barlow
  Condensed 132 px. El cuadro 0 es la miniatura ("Así funciona tu QR"). Subtítulo en y 1150.
- **Bloques 2–7 (`step`):** la escena sube sobre la cara al entrar y ocupa todo el cuadro.
  - Kicker "Paso N · …" 28 px + título 76 px en y 168–290.
  - Teléfono con cámara (K = 1,72); lo que se lee cae entre y 310 y 1330. La cámara nunca deja ver
    el borde de abajo del teléfono por encima de y 1340 (`GEO.step.floor`).
  - Subtítulo en una cápsula oscura centrada en y 1365 (Poppins 600, 44 px, una línea).
  - Debajo de 1440 no hay nada que leer: ahí va la interfaz de Instagram.
  - Fondo oscuro para el lado del público, claro para el puesto. Del 3 al 4, el QR crece hasta
    llenar el cuadro y un destello blanco pasa al visor de Seguridad. El 7 se apaga a negro.
- **Bloque 8 (`full`, close):** su cara entera sale del negro (0,6 s), título "Nos vemos en el
  Pitbull" y las marcas PLU × Pitbull. (El modo `card`, placa sin cara, queda disponible.)
- Colores con palabra: **Azul** (revisan) #1b4c8c, **Verde** (pasás) #217a45, **Rojo** (no pasa)
  #a11d1d. Los mismos del puesto.

## Sonido
La voz manda (está en el `<video>` de la toma). Sonidos reales del puesto (`checkinFeedback.js`)
a 0,4; toques y whoosh a 0,12. Sin música.

## Tiempos
- Sin toma: palabras / 2,75 por s + 0,65 s por bloque → ~52 s.
- Con `raw/toma.mp4` + `transcript.json` (`npm run transcribe`, Whisper medium, es): cada bloque
  dura lo que dura en la toma, sin los silencios entre bloques, y los subtítulos son las palabras
  reales. `raw/cortes.json` pisa los cortes si hubo repeticiones.
- Si un bloque dura más que sus tomas de la app, queda quieto el último cuadro.

## Personas y datos
Ficticias: Lucía Ferraro (entrada), Martina Rivas (atleta). Sede corregida a "La Troupé, Banfield".
Sin titular de cuenta bancaria en cuadro.

## Prohibido
Plantillas de "talking head" con stickers, emojis, barras de progreso, zooms sobre la cara, música
genérica, texto que hay que leer fuera de y 168–1440, subtítulos de más de una línea.
