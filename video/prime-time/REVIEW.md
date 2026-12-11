# REVIEW — Prime Time · La línea de selección

**Entregado:** `renders/prime-time-16x9-v5.mp4` (H.264, 1920×1080, 30 fps, 49,5 s, 15,7 MB).
Las v1–v4 quedan en `renders/` para comparar. Las fuentes de v4 están congeladas en
`versions/v4/` (ver Ronda 5).
Storyline A. B (tipografía al beat) y C (vuelo 3D) quedan en STORYLINES.md.

## Decisiones creativas
- El hilo conductor es "vos": un anillo celeste en la punta de la línea, la misma línea y el
  mismo nodo de la web. Recorre Temporada → Filtro 1 → Nacional → Filtro 2 → Prime Time.
- El fondo es la foto real del moleteado (`.bg-surface--steel`) con el mismo degradé de la
  sección. Hay un solo acento, el celeste, y el oro aparece únicamente en el logo.
- El pago: la caja Prime Time crece hasta ser el cuadro, "PRIME TIME" entra letra por letra
  ("TIME" en celeste, como en la web) y un único reflejo lo cruza.
- Todo el texto sale de `NATIONAL_CHAMPIONSHIP` (`npm run sync`; `npm run sync:check` lo
  verifica: 37/37 al día). El cupo no aparece porque `slots` vale `null`. Los anillos y las
  columnas son ilustrativos y no tienen cifras.

## Ronda 2: más elegante y más llamativo
- **DOTS explicado con la imagen:** cada anillo tiene el tamaño de su categoría de peso,
  como los discos de una barra. Nacional los ordena en columnas de liviana a pesada y, al
  entrar al ranking DOTS, todos quedan del mismo tamaño.
- **Filtro 1:** cuando la línea se apoya en la marca, los clasificados se encienden desde
  "vos" hacia afuera.
- **Entradas distintas según el tipo de texto:**
  - niveles y título de la regla: letra por letra, subiendo desde su línea de base;
  - reglas de los filtros: palabra por palabra, desde desenfocado;
  - texto de lectura: palabra por palabra, de gris a tinta;
  - antes de cada filtro, un trazo celeste.
- **Pago:** PRIME entra desde la izquierda y TIME desde la derecha, se traban en el centro y
  quedan quietos. El fondo se ilumina y se acerca, y los diez anillos aterrizan uno por uno.
- **Transiciones con causa:**
  - el escenario se cierra en una línea que viaja y se vuelve el subrayado de "No es una
    categoría diferente";
  - en `porque`, cada verbo aparece grande y sube a su nodo;
  - en el cierre, la línea cruza el cuadro a la altura de la barra del logo, se vuelve
    dorada y de ella se abre la marca.
- **Profundidad:** el fondo acompaña los movimientos de cámara con parallax, y se activó el
  desenfoque de movimiento real (`data-motion-blur="on"`).

## Ronda 3: la bandera y el ranking
- **Cierre con la bandera:** la bandera argentina de seda flamea a la derecha. Es el loop
  del equipo (`src/assets/atmosphere/national-flag-landscape.mp4`, copiado a
  `assets/flag.mp4`) y compone en `lighten`, como en la web. A la izquierda va el claim y
  después la marca PLU, que se abre desde su barra dorada. La escena dura 7,5 s y el film,
  49,5 s.
- **Ranking DOTS:** los anillos ya no cruzan la caja en diagonal. Caen derecho por su
  columna hasta la altura de su fila y recién ahí se reparten en horizontal a su puesto,
  igualando el tamaño al acomodarse.

## Ronda 4: partículas de magnesio
- Capa nueva `compositions/particulas.html` (canvas, determinista): polvo ambiente con
  profundidad, polvo de los descartados en el Filtro 1, estela de "vos", chispas en las
  llegadas, nube de magnesio en el choque PRIME/TIME y polvo dorado desde la barra del logo.
- La bandera pasó a `fondo.html`: en el cierre tapaba con su negro el moleteado y las
  partículas (el `lighten` no cruzaba el contexto de apilado de la escena).

## Ronda 5: transiciones con el hilo "vos"
Pedido: mejores transiciones, más llamativo, moderno y lujoso. La respuesta no fue sumar
efectos sino que **"vos" no se pierda nunca**. En v4 desaparecía con el diagrama a los 19,45 s y
dos de los tres cortes eran fundidos de la escena entera sobre un cuadro vacío, justo lo que esta
SPEC prohíbe. En v5 el mismo anillo celeste está en pantalla de 0 a 46,6 s. Cada escena sale
recogiéndose en él y la siguiente lo toma en el mismo píxel.

- **Pago y corte 1 (seleccion → regla, 19,4–23,0).** "Vos" ya no se funde con el mundo: sube
  montado en el centro del borde superior de la caja mientras esta se vuelve el escenario (mismo
  ease y duración, así no se despega) y queda ahí como broche durante PRIME TIME. Cuando el
  escenario se pliega, baja con el borde hasta la línea y la línea lo lleva hasta el cruce con
  la espina de la regla.
  - Arreglo de un error de v4: el `transformOrigin` de la línea de relevo venía en el "from" de
    un tween con `immediateRender: false` y no se aplicaba. La línea escalaba desde el centro
    (x 675–1434) y en el corte saltaba a x 192–952. Ahora se fija al armar la escena y la línea
    llega exactamente al subrayado.
- **Regla (23–31,5).** "Vos" baja por la espina con el nodo en la punta. Deja hueco el nodo de
  NO CAMBIA y se queda como el nodo de CAMBIA: lo que cambia es tu sesión.
- **Corte 2 (regla → porque, 31,3–32,2).** Antes era un fundido de toda la escena. Ahora el
  título se hunde en su línea (el espejo de su entrada), el subrayado se retrae hasta el cruce,
  la espina baja hasta "vos" y en el 31,5 solo queda el anillo. En `porque` "vos" viaja a la
  cabeza de la línea y la baja en la punta: cada verbo llega cuando el anillo pasa por su nodo.
  El fondo lo sigue con parallax (18 px).
- **Corte 3 (porque → cierre, 41,78–42,0).** Antes era un fundido. Ahora la línea se recoge
  hacia abajo hasta "vos" y cada motivo se va cuando el borde lo cruza. "Vos" queda quieto al
  pie del claim.
- **Cierre (42–49,5).** La bandera entra con un barrido de luz de izquierda a derecha, al ritmo
  de la lectura del claim (antes: fundido). Cuando el claim sale, "vos" sube al extremo de la
  barra del logo y la dibuja con el nodo en la punta. La línea se vuelve dorada, "vos" se funde
  en ella y de esa barra se abre la marca. El anillo de un atleta termina siendo la barra de
  PLU. El oro sigue apareciendo solo en el logo.
- **Partículas.** La estela de "vos" lo acompaña en los viajes nuevos, con una semilla propia
  (5050) para no alterar las ráfagas de v4. El polvo dorado pasó de 45,85 a 46,2 s porque la
  barra se vuelve dorada después (ahora la dibuja "vos"). Las llegadas (8,78 / 17,58) y el
  aplauso (20,3) no cambiaron: la selección mantiene sus tiempos.
- Sin cambios de texto. `node scripts/sync-copy.mjs es --check`: 37/37 al día.

**Cómo volver a v4.** `versions/v4/` es un proyecto HyperFrames completo con las fuentes tal
como se renderizó v4 (index.html, compositions/, assets/, hyperframes.json, package.json). Para
regenerarlo: `cd versions/v4 && npx --yes hyperframes@0.9.41 render --quality looks -o
../../renders/prime-time-16x9-v4.mp4`. Lint de esa copia: 0 errores. `sync-copy.mjs` solo
recorre `compositions/` de la raíz (v5), así que la copia de v4 queda congelada con el texto
de ese momento.

**Chequeos de la ronda 5.** `check`: 0 errores. Quedan las mismas tres advertencias de v4
(`film_silent`, `contrast_aa_failure` transitorio a los 13,75 s, `composition_file_too_large`).
Revisé cuadro a cuadro los cortes en el render final: 22,93 · 22,97 · 23,0 · 31,43 · 31,47 ·
31,5 · 41,93 · 41,97 · 42,0. También 19,5–20,1 (el anillo sobre el borde), 24,3–27,5 (la
espina), 32,0–34,5 (la cabeza de la línea) y 45,3–46,8 (barra y logo).

**Lo más flojo ahora.** El nodo de IDENTIFICAR queda tapado por "vos" al final de `porque`,
porque la línea termina justo en esa fila. Tampoco vi el video a velocidad real de punta a
punta, solo cuadros.

## Medido vs. mirado
- `check`: 0 errores. Contraste 41/41 OK. Texto ≥ 28 px.
- Advertencias que quedan a propósito:
  - `film_silent`: no hay música con derechos y no se usó catálogo pago.
  - `contrast_aa_failure` a los 13,47 s: el chequeo cae en medio del paso de gris a tinta del
    texto del Filtro 2. Es transitorio y buscado; al terminar, el texto pasa AA.
  - `composition_file_too_large`: seleccion.html es una toma continua y partirla rompe la
    cámara.
- Revisé las hojas de cuadros en 1 · 4,8 · 8,9 · 11 · 15,2 · 17,8 · 19,7 · 21,5 · 27 ·
  39,5 · 43,5 · 46,5 s y el tramo 6,6–9,4 s en 8 cuadros. También dos cuadros del MP4 final.
- No revisé: la lectura en un teléfono a 360 px ni el video a velocidad real de punta a punta
  (solo cuadros sueltos).

## La toma más débil y qué haría con más tiempo
- La caja ya no crece vacía: el título entra al 60 % del crecimiento (arreglado en la
  ronda 2).
- El tramo de 13 a 14 s ya está arreglado (ronda 3).
- Lo más flojo ahora: entre 13,3 y 13,5 s, mientras caen, los anillos de distintas
  columnas llegan a alturas distintas y por un instante el conjunto se ve disperso.
- La versión 9:16 todavía no existe. Hay que recomponerla (columna única: texto arriba y
  diagrama abajo), no achicar la de 16:9.

## Sonido
Sin audio. Para sumarlo, poné un tema con derechos en `assets/music.mp3` y agregá un
`<audio id="musica" ...>` en index.html. Ver la guía de sonido de HyperFrames.

## Ronda 6 (08/12) · ritmo y versión vertical
**Qué cambió.**
- 16:9 (renders/prime-time-16x9-v6.mp4, 47,7 s, 15,5 MB): sin los ~3,5 s quietos al final
  de la regla ni los ~2,5 s al final de porque.
- El hueco de 19,5–19,7 s (anillos que desaparecían y volvían a 20,6 s) y el cuadro de caja
  vacía de 22,6 s ya no existen: los diez viajan redondos de la caja a su fila y se pliegan
  con el escenario.
- Vertical (vertical/renders/prime-time-9x16-v1.mp4): recompuesta para Reels e historias.
  Ver SPEC, "v6 y vertical".

**Medido vs. mirado.**
- `check` 0 errores en las dos. Quedan los mismos avisos de siempre: contraste transitorio a
  los 13,25 s (texto entintándose), seleccion.html largo y sin audio (elegido).
- 16:9: miré el pago cuadro a cuadro (19,38–23 s), los cortes de 30,7 y 40,2 s, el cierre, y
  ocho cuadros del MP4 final. "vos" queda en el mismo píxel a los dos lados de cada corte.
- Vertical: 20 cuadros de 0,6 a 47,5 s. La primera prueba mostró dos fallas que ya
  arreglé: los bloques de texto habían quedado dentro del envoltorio escalado y salían del
  cuadro, y la caja Nacional subía a la zona del texto.

**Lo más flojo ahora.**
- En la vertical, el texto chico de porque (30 px) es el mínimo legible: no se puede achicar
  más.
- La bandera ocupa la franja de abajo, donde Instagram dibuja la descripción. Es decorativa
  y no se pierde nada, pero en el feed se va a ver tapada en parte.
- No miré ninguna de las dos a velocidad real en un teléfono.

