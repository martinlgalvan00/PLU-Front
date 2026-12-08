# Prime Time — video (HyperFrames)

**Lo único que tiene que quedar:** a Prime Time no se llega solo clasificando al Nacional.
Hacen falta dos filtros: el Total Mínimo de tu categoría y el Ranking DOTS entre los Open.

**Fuente única:** todo el texto sale de `primeTime` en `src/lib/content/es.js` (y `en.js`),
exportado a `video/prime-time/data/copy.json` por un script. Si cambia el copy de la web,
el video se regenera con el mismo texto. No hay números inventados: el cupo se muestra
solo si `edition.primeTime.slots` está publicado; las cantidades de puntos o carriles
son ilustrativas y no llevan cifras.

**Supuestos:** de 35 a 45 s · 1920×1080 a 30 fps y una versión 1080×1920 para reels ·
sin voz en off · música: un tema con derechos que aporte el usuario, o efectos sintetizados
localmente. Nada pago (sin voces ni música de catálogo de HeyGen) sin pedir permiso antes.

---

## A · La línea de selección (recomendada)

Es la misma línea celeste que recorre la web, así el video y la página cuentan la historia
con el mismo dibujo.

**Recurso y forma:** un solo diagrama que crece, en una toma continua sin cortes. El viewer
sigue a un punto (un atleta) desde la temporada hasta el escenario. La cámara nunca corta:
baja junto con la línea de un nivel al siguiente.

- **Primeros 2 s:** una nube de puntos grafito sobre obsidiana; uno se enciende en celeste
  y se lee "TEMPORADA".
- **Beats:** Temporada → la línea baja y cruza el Filtro 1 (una barra horizontal
  "TOTALES MÍNIMOS POR CATEGORÍA DE PESO": los puntos que no llegan se apagan) → Nacional
  (los clasificados se ordenan en carriles por categoría) → Filtro 2 (los carriles se
  funden en una sola fila ordenada por DOTS) → los primeros suben → PRIME TIME se enciende
  (el reflejo de la cima, como en la web) → "No es una categoría diferente: competís en la
  tuya" → los seis verbos de "¿Por qué Prime Time?", uno por golpe → placa: marca PLU +
  "Campeonato Nacional".
- **Look:** fondo obsidiana con la textura steel de la sección. Barlow Condensed en
  mayúsculas para los niveles y Poppins para el texto. Un solo acento celeste, que es la
  línea, y el oro de distinción solo en la cima.
- **Sonido:** pulso grave que avanza con la línea, un "clic" seco en cada filtro y un acorde
  abierto al llegar a Prime Time.

## B · El reglamento en tipografía

Es el más "estilo PPT": cada idea ocupa la pantalla entera.

**Recurso y forma:** el texto lleva el argumento y se corta al ritmo de la música. Palabras
gigantes, campos de color de la paleta (obsidiana, azul nacional, celeste) y grillas que
cambian cada medio compás. Es ideal para el 9:16.

- **Primeros 2 s:** "NO ALCANZA" ocupa la pantalla; al golpe siguiente se completa
  "SOLO CON CLASIFICAR AL NACIONAL".
- **Beats:** TEMPORADA → FILTRO 1 / TOTALES MÍNIMOS (cada palabra en su golpe) → NACIONAL
  → FILTRO 2 / RANKING DOTS ("pondera el total por el peso corporal") → PRIME TIME a
  pantalla llena → NO CAMBIA / CAMBIA en pantalla dividida que se resuelve en una →
  JERARQUIZAR · PREMIAR · REUNIR · GENERAR · CREAR · IDENTIFICAR → placa PLU.
- **Look:** campos planos de color sin texturas, Barlow Condensed a 300–400 px y cortes
  secos. El celeste aparece solo en la palabra clave de cada frase.
- **Sonido:** necesita un tema con pulso marcado (120–130 BPM), porque el corte depende
  del beat.

## C · El escenario (la apuesta)

Es la escena 3D de la web convertida en película.

**Recurso y forma:** un vuelo por un solo mundo. Reusa los discos de pesas instanciados de
`nationalPrimeScene.js` en three.js dentro de HyperFrames, con una cámara cinematográfica
en lugar de la cámara atada al scroll.

- **Primeros 2 s:** la cámara atraviesa la nube de discos y la línea de luz del Total Mínimo
  barre de abajo hacia arriba.
- **Beats:** nube (Temporada) → barrido del Filtro 1 (caen los que no llegan) → 8 columnas
  (Nacional) → se funden en la franja DOTS → la cámara sube con los primeros al escenario
  iluminado y gira para mostrar las gradas → título PRIME TIME sobre el escenario →
  placa PLU.
- **Look:** el mismo shader y la misma paleta que la web. Los títulos se superponen en
  Barlow Condensed.
- **Sonido:** ambiente de estadio grave y un golpe al llegar al escenario.
- **Costo:** es el render más pesado (WebGL cuadro por cuadro) y el que más tarda en
  iterarse.
