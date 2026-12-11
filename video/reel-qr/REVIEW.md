# REVIEW — "Así funciona tu QR" (borrador v11, 11/12)

v10: transiciones con sentido (sube con la cara que se achica; deslizar entre pasos del mismo lado; giro
público→Seguridad; un solo recuadro que se desliza; el último se aleja). v11: dos pasos nuevos para
"todos los QRs y cómo se venden": `venta` (mostrador: efectivo y QR al toque; toma `mostrador` filmada de
la story Demo/ReelMostrador, src/components/admin/ManualTicketSaleDialog.reel.demo.stories.jsx) y
`calor` (entrenador: dos QRs, entrada en calor y puerta, el mismo día; toma `coach` copiada de
entrada-flujo). 11 rótulos, 74,9 s (el usuario aceptó pasar el minuto). Render:
`renders/reel-qr-borrador-v11.mp4`. Backups build.v9/v10.mjs en el scratchpad.

## v9

v9 (pedido: "se sigue sin ver claramente": app chica, todo oscuro, no se entiende qué mirar, va rápido;
eligió "app grande, cara chica"): la app ocupa x 60–1020, y 70–1250 a escala 1,5 sobre fondo claro; su
cara en un círculo de 260 px abajo (una sola capa #cam que se achica/agranda al entrar/salir del paso a
paso); recuadro amarillo con el resto atenuado (spots, px css 390×844 medidos sobre cuadros con grilla) y
la cámara centra cada recuadro; +1 s por paso (STEP_PAD, en la toma sin pisar la frase siguiente).
58,5 s. Render: `renders/reel-qr-borrador-v9.mp4`. Backup de v8: build.v8.mjs en el scratchpad.

## v8

v8 (pedido: "los subtítulos son muy feos, quizá los sacaría; mejorar cómo se presenta; subtítulos de lo
que yo digo"): sin subtítulos mientras no haya toma (nunca se inventan); con la toma salen de su
transcripción, sobrios (44 px, frase entera, sin resaltado ni contorno). En cada paso él habla solo 1 s
(LEAD) y recién ahí sube la tarjeta de la app; corte de zoom a su cara cuando entra la tarjeta.
Render: `renders/reel-qr-borrador-v8.mp4`. Backup de v7: build.v7.mjs en el scratchpad.

## v7

v7 (pedido: "más claro"): rótulos numerados debajo de la tarjeta (1 Comprás y pagás … 9 Sin internet:
sigue andando), tarjeta más grande (780×940, escala 1,32: la app llena el ancho, sin barras negras).
Render: `renders/reel-qr-borrador-v7.mp4`. Backup de v6: build.v6.mjs en el scratchpad.

## v6

v6: el usuario dijo que v5 "es muy IA" (diseño de plantilla, teléfono dibujado, guion de manual,
transiciones notorias). Rehecho como reel de creador: cara siempre, cortes de zoom, tarjeta con la
grabación real, subtítulos palabra por palabra, guion hablado. 52,5 s. Render:
`renders/reel-qr-borrador-v6.mp4`. Backup de v5: build.v5.mjs en el scratchpad.

## v5

v5 (pedido: "mejorá las transiciones, primera y última toma full cam, la cam más grande, subtítulos
abajo"): la cámara se achica/agranda en una sola capa entre la cara entera y la ventana (280×352, antes
196×246); empuje vertical del teléfono entre pasos con salida del título; título de apertura que sale
antes del cambio; subtítulos en y 1490. Render: `renders/reel-qr-borrador-v5.mp4`.

## v4

v4: la cara está en todo el video (pedido: "que esté mi cara, con buena edición"): ventana PIP en el
paso a paso, cierre con la cara entera desde el negro, acercamientos lentos. Teleprompter nuevo: una
frase por pantalla, cuenta de 3, espacio/clic para pasar, ← para volver, "Sigue:" con la próxima.
Render: `renders/reel-qr-borrador-v4.mp4`.


v3 (plu-front-dd, a pedido del usuario: "primero mi cara, después el paso a paso", 40–60 s):
- Estructura: cara entera solo en el bloque 1; los bloques 2–7 pasan a pantalla completa (`step`)
  con la voz encima; cierre en placa (`card`), sin cara. 129 palabras → ~52 s estimados.
- Guion más corto y numerado ("Paso 1 · Tu entrada" … "Paso 6 · Si algo no da").
- La compra arranca en la lista (el héroe → lista pasaba por 0,4 s de negro del fundido de la app) y
  muestra elegir, pagar y mandar el comprobante antes del QR.
- Cámara del paso a paso: lo que se lee entre y 310 y 1330, el borde del teléfono nunca sube de
  1340, subtítulo en cápsula en 1365.
- `check`: 0 errores. Render: `renders/reel-qr-borrador-v3.mp4` (cara de relleno).

# REVIEW — "Así funciona tu QR" (borrador v2, 10/12)

Estado: armado completo con **cara de relleno** ("TU CÁMARA") y tiempos estimados (palabras / 2,75 por s).
El corte final depende de `raw/toma.mp4`; ver `guion/GUION.md`.

## Decisiones
- Un reel, 8 bloques. Abre y cierra con la cara entera (gancho y despedida); el medio es pantalla
  partida: app arriba (lo que pasa de verdad), subtítulo en una franja fija, cara abajo.
- Orden del relato: comprador → atleta → mostrar en la puerta → lo que ve Seguridad (azul → verde → rojo)
  → sin internet. El paso del teléfono del público al puesto es un solo movimiento: el QR crece hasta
  llenar el cuadro y se funde con el visor de la cámara de Seguridad.
- Lado del público en fondo oscuro, puesto en fondo claro (como en la app real).
- Sin música: la voz manda; sonidos reales del puesto a 0,4.

## Qué se midió y qué solo se miró
- `check`: 0 errores. Quedan a propósito:
  - `nested_media_start_basis_ambiguous` (×3): el segundo video de cada escena arranca a mitad de
    escena, con tiempo local; es lo buscado.
  - `container_overflow` en `#face-move`: la toma baja ~800 px en la pantalla partida y lo que sobra se
    recorta a propósito.
- `snapshot --review`: hoja de cuadros por escena, los 7 cortes y la hoja a 360 px. Corregido después:
  - **P0 destello:** el destello del corte 4→5 se aplicaba desde el inicio de la escena y quedaba
    todo blanco de golpe, tapando el zoom del QR → ahora es una rampa de 0,3 s al final de la escena.
  - **P0 subtítulos:** cortaban frases a la mitad ("tu QR es tu", "muestra a qué") → ahora frases de
    ≤5 palabras / 28 caracteres, cortan en puntuación y en pausas ≥150 ms de la toma, nunca terminan
    en artículo/preposición/conector, y la última palabra de una oración no queda sola.
  - **P1 títulos pegados al teléfono:** ventana bajada a y 312, con un fundido de 56 px arriba.
  - **P1 cuadros quietos** (2–3 s cuando la voz dura más que la toma): ahora acercamiento lento de 5 %.
  - **P1 corte verde→rojo:** arrancaba con 0,5 s de "Listo para escanear" y la ficha vacía → empieza
    en 1,25 s de la toma.
  - **P1 pase del atleta:** la toma vieja era corta y el reloj se congelaba → toma nueva de 14 s; la
    usamos desde 3,6 s (antes de eso está negra por la animación de entrada).
- El sonido se midió (puntos de inicio), no se escuchó.

## Lo más flojo y qué haría con más tiempo
- El bloque 2 (comprador) arranca en medio de la pantalla de transferencia: quien no compró no ve de
  dónde viene. Lo cubre el reel de venta (`video/reel-venta`); acá alcanza con "se habilita al pagar".
- Con la toma real hay que revisar: que `FACE_Y` centre la cara en la franja de abajo, que el subtítulo
  de cara completa (y 1150) no caiga sobre algo claro, y el nivel de la voz (normalizar a −14 LUFS).
