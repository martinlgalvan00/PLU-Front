# SPEC — Prime Time · La línea de selección (storyline A)

GOAL:    que quien lo vea termine entendiendo que a Prime Time no se llega solo
         clasificando al Nacional: hay dos filtros, Totales Mínimos y Ranking DOTS.
OUTPUT:  HyperFrames, 1920 × 1080, 30 fps. Sin audio (no hay pista con derechos;
         nada pago de catálogo sin OK del usuario).
TIME:    (v6) 47,7 s × 30 = 1431 cuadros. Escenas: seleccion 0–23 s · regla 23–30,7 s ·
         porque 30,7–40,2 s · cierre 40,2–47,7 s. (v5: 49,5 s; regla 8,5 s y porque 10,5 s.) Capas: fondo (moleteado + bandera) · particulas ·
         escenas.

FUENTE:  todo texto con `data-copy="<ruta>"` sale de `NATIONAL_CHAMPIONSHIP` en
         src/lib/content/es.js (y el año de la edición, de src/data/nationalChampionship.js).
         `npm run sync` (scripts/sync-copy.mjs) reescribe esos textos; no se editan a mano.
         Sin cifras: el cupo no figura (edition.primeTime.slots = null). Cantidad de
         anillos y columnas: ilustrativas, sin números en pantalla.

LOOK:    ground #05070A (obsidiana) + foto real del moleteado de la barra
         (assets/knurl.webp, la misma de `.bg-surface--steel`) al 22 %, tapada por un
         degradé 100° obsidiana 8 % → 70 % → 40 % como en la web: la izquierda queda
         oscura para el texto.
         ink #F5FAFF (ice-white); ink 2 #DCE7F0 al 78 %; grafito de anillos #4A5A6C.
         UN acento: #75BFEA (celeste argentino) = la línea de selección, sus nodos,
         la regla de cada filtro y "TIME". En ningún otro lado.
         Display: Barlow Condensed 700, mayúsculas, tracking 0.02em:
           niveles 132 px, reglas 64 px (600), PRIME TIME 260 px, claim 120 px.
         Texto: Poppins 400 34 px / 1.45, ancho 600 px; eyebrow Poppins 600 26 px,
           tracking 0.16em, mayúsculas (como `.national-eyebrow`).
         Sin sombras, sin glow, sin blur decorativo. Márgenes: x 192 px, y 108 px
         (title-safe 80 %).
OBJECTS: anillo = disco de pesas visto de frente: círculo de 2 px de trazo + punto
         central de 3 px (el mismo dibujo de la escena 3D de la web).
         tamaño = categoría de peso (8 radios, 6–15,8 px); DOTS los iguala a 10 px.
         "vos" = un anillo celeste relleno, r 12 px.
         filtro 1 = una línea horizontal celeste de 3 px que barre de abajo hacia arriba.
         nivel = caja de borde 1 px #DCE7F0 al 28 %, como `.national-prime__bar`;
         al llegar la línea, su borde superior se enciende desde el centro (2 px celeste).
         línea de selección = trazo de 3 px celeste con nodo r 7 px y anillo 3 px al 24 %,
         idéntico al de la web.
MOTION:  llegadas expo.out (0,5–0,7 s); cámara y cambios de lugar power2.inOut (1,6–2 s);
         salidas power3.in, 40 % más cortas; la línea se dibuja con power1.inOut, con el
         nodo siempre en la punta. Títulos: por palabra, blur 6 px → 0 y opacidad 0 → 1
         en 0,13 s, 0,067 s entre palabras, sin traslación; una vez apoyados, quietos.
         Cambio de texto = blur swap (salida 0,18 s, 8 px).
SHOTS:
  seleccion 0,0–3,4   campo de 120 anillos grafito a la derecha; TEMPORADA ya en
                      pantalla (cuadro 0 = miniatura). 0,3 "vos" se enciende. Lee:
                      "Atletas que compiten en el calendario PLU".
  seleccion 3,4–9,6   FILTRO 1. La línea de luz sube de y 960 a 480 (3,8–5,6): cada anillo
                      que queda abajo se apaga (0,12) y cae 24 px cuando la línea lo cruza.
                      Lee: regla + "Tu total se compara…" (17 palabras, 5,6 s).
  seleccion 6,6–9,6   los clasificados bajan a 8 columnas dentro de la caja NACIONAL;
                      la cámara baja 1080 px; la línea baja desde "vos" hasta la caja
                      y enciende su borde superior al llegar (8,8).
  seleccion 9,6–12,2  NACIONAL + "Clasificados de todas las categorías de peso".
  seleccion 12,2–19,4 FILTRO 2. Las columnas se funden en una franja ordenada por DOTS
                      (12,6–14,4), cámara a la zona 3; corte: los primeros se aclaran y el
                      resto baja a 0,35 (15,0); la línea sigue hasta la caja Prime Time y
                      los primeros entran en ella (16,0–17,6). Lee: regla + texto DOTS
                      (21 palabras, 6,8 s).
  seleccion 19,4–23,0 PAGO: la columna de texto sale; la caja Prime Time crece hasta ser el
                      cuadro (0,65 s, power2.inOut); "PRIME TIME" llega por letra (260 px);
                      un reflejo la cruza una sola vez; "La tanda especial de mayor nivel".
                      (v5) "vos" no se funde con el diagrama: sube montado en el centro del
                      borde superior de la caja (960, 55) y, al plegarse el escenario
                      (22,5–22,75, power3.in), baja con el borde hasta la línea; la línea lo
                      lleva (22,74–22,99, power3.out) al cruce con la espina de la regla
                      (561,5 · 405,5).
  regla     0–8,5     IMPORTANTE / NO ES UNA CATEGORÍA DIFERENTE; la línea subraya el
                      título; NO CAMBIA (2 ítems) y CAMBIA (1 ítem, nodo celeste).
                      (v5) "vos" baja por la espina con el nodo en la punta: deja hueco el nodo
                      de NO CAMBIA y queda como el nodo de CAMBIA. Salida (7,82–8,46): el título
                      se hunde en su línea, el subrayado se retrae al cruce y la espina baja
                      hasta "vos"; en 8,5 solo queda "vos".
  porque    0–10,5    ¿POR QUÉ PRIME TIME? La línea baja por la izquierda y en cada nodo
                      llega un verbo con su texto, uno por segundo; los seis quedan.
                      (v5) 0–0,7: "vos" viaja desde el nodo de CAMBIA a la cabeza de la línea
                      (230,5 · 290, power2.inOut) y la baja en la punta. Salida (9,78–10,4): la
                      línea se recoge hacia abajo hasta "vos" y cada fila se va cuando el borde
                      la cruza; en 10,5 solo queda "vos" (230,5 · 872).
  cierre    0–7,5     claim "No alcanza solo con clasificar al Nacional." por palabra de
                      gris a tinta, con "vos" quieto al pie; sale (3,2); "vos" sube al
                      extremo izquierdo de la barra del logo (3,25–3,8) y la dibuja con el
                      nodo en la punta (3,8–4,4, power1.inOut); la línea se vuelve dorada
                      (4,2), "vos" se funde en ella (4,38) y de la barra se abre el logo PLU
                      (4,45); "Campeonato Nacional · Edición 2027" (5,0) y 2 s de quietud.
BANNED:  la misma entrada para todos los textos; transiciones sin causa (fundidos);
         vacío oscuro con cosas chicas flotando (el campo de anillos ocupa ≥ 50 % del
         ancho); glow, bloom, partículas decorativas (las de compositions/particulas.html son
         magnesio con causa: ver PARTÍCULAS); gradientes azul/violeta; cards de
         vidrio; todo centrado; todo entrando con fade + slide-up; texto que se mueve
         mientras se lee; tres cards en fila; logo en una esquina; números inventados
         (cupo, cantidad de atletas); gradient text.
PARTÍCULAS (pedido del usuario, ronda 4): magnesio/tiza, motas nítidas sin glow ni blur,
         dibujadas en canvas desde t con semilla fija, entre el fondo y las escenas.
         Ambiente (polvo en la luz, parallax) · Filtro 1 (los que no llegan se deshacen en
         polvo) · estela de "vos" · chispas al encenderse Nacional y Prime Time · nube de
         magnesio en el choque PRIME/TIME · polvo dorado de la barra del logo (v5: 46,2 s) ·
         (v5) estela de "vos" en sus viajes entre escenas (semilla propia, 5050, para no
         alterar las ráfagas de v4).
BANDERA: loop de seda del equipo (assets/flag.mp4) en fondo.html desde 40,2 s (v6; 42 s en v5), `lighten`.
         (v5) El `lighten` y una máscara van en un envoltorio (#fondo-flagwrap): la bandera
         entra con un barrido de luz de izquierda a derecha (borde suave 30 %, 42,0–43,5,
         power2.inOut), no con un fundido.
VOS (v5): "vos" es un solo anillo celeste (núcleo r 12 + halo r 18 al 24 %) que no
         desaparece nunca: de 0 a 46,6 s siempre está en pantalla, y cada corte entre escenas
         lo deja en el punto exacto donde lo toma la escena siguiente. Ningún corte es un
         fundido de toda la escena: cada escena sale recogiéndose en "vos". El fondo lo sigue
         con parallax cuando sube (31,5 y 45,25).
QA:      1,0 (miniatura y vos) · 4,8 (barrido a mitad) · 8,9 (llegada a NACIONAL) ·
         15,2 (corte DOTS) · 21,0 (PRIME TIME) · 27,0 (regla) · 39,5 (seis verbos) ·
         46,5 (logo). (v5) Cortes, cuadro a cuadro: 22,93 · 22,97 · 23,0 · 31,43 · 31,47 ·
         31,5 · 41,93 · 41,97 · 42,0 (el anillo en el mismo píxel a los dos lados).

## v6 y vertical 9:16 (08/12)
- v6 16:9: mismas escenas, sin tramos quietos. La regla sale 0,8 s antes y porque 1,0 s
  antes; todo lo posterior se corre (cierre arranca en 40,2 s). Los diez de la tanda viajan
  en coordenadas de pantalla (#s1-pt-leaders) desde la caja hasta su fila mientras crece
  el escenario, y bajan con él al plegarse: ya no hay cuadro de caja vacía.
- Vertical (`vertical/`, 1080 × 1920, mismos tiempos que v6): recompuesta, no achicada.
  - Texto en la franja 190–670; nada en los 168 px de arriba (barra de la app).
  - Diagrama al 80 % debajo del texto: pantalla = 0,8·mundo + (−492, 554), con máscara
    640→720 px para que lo que sube la cámara no pise el texto. particulas.html usa la
    misma cuenta.
  - Pago: PRIME sobre TIME, escenario 972 × 1140 (y 180–1320).
  - Regla y porque en una columna: espina en x 111,5, la misma en las dos escenas, así
    "vos" sube y baja en línea recta. Los verbos de porque nacen grandes (×1,7) en su
    lugar, porque no hay hueco a la derecha.
  - Cierre: logo a 900 px; su barra dorada en y 737,5, la misma altura que el subrayado
    de la regla. La bandera flamea en la mitad de abajo y entra con un barrido de abajo
    hacia arriba.
  - Textos: `npm run sync` dentro de `vertical/` (su script apunta un nivel más arriba).

