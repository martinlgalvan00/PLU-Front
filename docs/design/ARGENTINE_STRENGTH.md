# Argentine Strength — sistema visual de PLU Argentina

Rediseño premium del frontend público (rama `feature/premium-ux-ui-redesign`, base `dev`).
Este documento es la referencia de diseño vigente. Ante cualquier diferencia, el código manda:
`src/styles/tokens/palette.css`, `src/styles/themes/{dark,light}.css`, `src/styles/variables.css`
y `src/styles/backgrounds.css`.

> Documentos desalineados: `docs/UX_UI_GUIDELINES.md`, `docs/DESIGN_FACELIFT_SPEC.md`,
> `docs/DESIGN_ARTIFACT_PLU_ARG.md` y `docs/PLU_BRAND_ALIGNMENT.md` todavía describen el oro como
> color de acción y Poppins como única familia. Sus secciones de color y tipografía quedan
> reemplazadas por este documento.

## Decisiones del usuario

| Tema | Decisión |
|---|---|
| Oro | Solo acento: récords, podio, membresía y chip de la credencial. El CTA pasa a celeste (dark) y azul nacional (light). Logo intacto. |
| Tipografía | Barlow Condensed solo para titulares display de páginas públicas; Poppins sigue en texto funcional y en todo el panel. |
| Fotos | Imágenes de ambiente (seda, knurl, manga de barra, mapa, bandera, magnesio). Única foto con persona: el peso muerto en B/N, aprobada solo como ambiente (anónima, decorativa, sin presentarla como atleta de PLU) y usada solo en la 404. Las demás fotos de atletas aportadas no son de PLU y no se usan. |
| Nacional | Solo datos confirmados; el resto se muestra "A confirmar" y se completa desde un archivo de datos por edición. |

## Paleta

### Primitivas de firma (`palette.css`)

| Token | Valor | Rol |
|---|---|---|
| `--plu-obsidian` | `#05070a` | Canvas oscuro, texto sobre celeste |
| `--plu-carbon` | `#0c1118` | Superficie oscura |
| `--plu-midnight` | `#101e30` | Texto principal en light, bandas |
| `--plu-atlantic` | `#102c49` | Profundidad azul |
| `--plu-national-blue` | `#194f91` | Acción y acento en light |
| `--plu-argentina-sky` | `#75bfea` | Acción y acento en dark |
| `--plu-glacier` | `#b9e3fa` | Brillos, degradés de titular |
| `--plu-ice-white` | `#f5faff` | Canvas claro |
| `--plu-steel` | `#52667d` | Texto atenuado en light |
| `--plu-titanium` | `#a8b7c8` | Texto atenuado en dark |
| `--plu-platinum` | `#dce7f0` | Reflejos metálicos |

Escala `--plu-blue-50…950` (400 = celeste argentino, 700 = azul nacional, 900 = atlántico). Los
primitivos de oro se conservan para la distinción. `--plu-warm-*` y `--plu-cool-*` quedan como
alias heredados que ahora resuelven a papel frío y obsidiana.

### Semánticos

| Token | Dark | Light |
|---|---|---|
| `--color-accent` / `--color-brand-action` | celeste argentino | azul nacional |
| `--color-brand-action-text` | obsidiana | blanco |
| `--color-text-primary` | blanco | midnight |
| `--color-text-secondary` | `#cdd8e4` | `#2a3b52` |
| `--color-text-muted` | titanio | acero |
| `--color-brand-distinction*` | oro (ink on dark) | oro (ink) |

`--color-brand-gold*` es un **alias heredado del acento**: dejó de ser oro para que los cientos
de usos existentes migraran sin tocar cada regla. En código nuevo, usá `--color-accent*` para el
acento y `--color-brand-distinction*` para el oro real.

Cualquier texto sobre un relleno de acento usa `--color-brand-action-text`. Un oscuro fijo
se vuelve ilegible en light, donde el acento es azul nacional.

### Contraste medido (WCAG 2.x, cálculo de luminancia relativa)

| Par | Ratio |
|---|---|
| Dark · texto principal / obsidiana | 20.17 |
| Dark · texto secundario / obsidiana | 13.96 |
| Dark · texto atenuado / obsidiana | 9.87 |
| Dark · celeste / obsidiana (y texto del CTA) | 9.99 |
| Light · texto principal / ice white | 16.00 |
| Light · texto secundario / ice white | 10.84 |
| Light · texto atenuado / ice white | 5.63 |
| Light · azul nacional / ice white | 7.79 |
| Light · texto del CTA (blanco / azul nacional) | 8.18 |

### Degradés

`--plu-gradient-argentine-signature`, `-midnight-championship`, `-titanium-steel`,
`-glacier-white`, `-atlantic-blue` y `-national-silk` (franjas celeste/blanco/celeste).
`--gradient-national` es la regla de 3px celeste-blanco-celeste (`.national-rule`): una firma
breve, nunca un fondo.

## Tipografía

- `--font-headline`: Barlow Condensed 500/600/700 (Google Fonts, cargada en `index.html`).
  Uppercase, `--font-headline-leading: .92`, `--font-headline-tracking: -0.005em`.
- Escalas display: `--type-display-xl/lg/md/sm`; eyebrow `--type-eyebrow` (11px) con
  `--type-eyebrow-tracking: .22em`.
- Poppins (`--font-family`) para body, botones, formularios y admin.

## Fondos (`backgrounds.css`)

Capas por pseudo-elementos (`.bg-surface` + variante), siempre detrás del contenido:

| Clase | Material |
|---|---|
| `.surface-dark-island` | Banda oscura en ambos temas; redeclara texto, bordes, acento y acción |
| `.bg-surface--midnight` | Obsidiana → midnight → atlántico |
| `.bg-surface--atlantic` | Bruma azul (adaptada en light) |
| `.bg-surface--glacier` | Papel frío |
| `.bg-surface--grid` | Retícula técnica tenue |
| `.bg-surface--steel` | Knurl de barra (AVIF/WebP) |
| `.bg-surface--silk` | Seda argentina, deriva one-shot de 9s |
| `.bg-surface--flag` | Bandera, revelado de 1.4s; versión 960 en mobile |
| `.bg-surface--sleeve` | Manga de barra |
| `.bg-surface--chalk` | Polvo de magnesio (foto estática, revelado one-shot). Cierre global del footer; ahí la foto es el fallback de la escena three.js (`ChalkField`): corriente de magnesio en WebGL, excepción pedida por el usuario a "sin partículas ni loops". Se carga al acercarse, corre solo en pantalla y se apaga sin WebGL, en gama baja o con reducir movimiento |
| `.bg-surface--deadlift` | Peso muerto en B/N con viraje atlántico. Solo la 404 |
| `.bg-surface--grain` | Ruido SVG al 6% (usa `::after`: no combinar con otra capa que use `::after`) |

El presupuesto es un efecto atmosférico por sección. Con `prefers-reduced-motion`, la seda
y la bandera quedan quietas.

**Portada del Nacional: la bandera flameando (`NationalFlagVideo`).** Excepción pedida por el
usuario a "nada anima en loop", solo en esta portada (próximamente y completa), en lugar de
la seda. Es un video propio, no un stock: la bandera oficial (SVG de dominio público) en seda
sobre `--plu-obsidian`, renderizada con three.js cuadro por cuadro en un loop de 8 s sin
salto (`scripts/national-flag/render-national-flag.mjs`). Dos cortes: 16:9 con la bandera a
la derecha y 9:16 con la bandera arriba (hasta proporción cuadrada); en vertical ocupa solo
la fila libre arriba del texto y, si mide menos de 150 px, no se muestra. Primero se pinta el
cuadro quieto (AVIF/WebP); el video lo reemplaza cuando ya corre. Con reducir movimiento,
ahorro de datos o reproducción automática bloqueada queda el cuadro quieto; se pausa fuera de
pantalla y con la pestaña oculta. No se usan clips de bancos de imágenes: tienen licencia
por uso y la vista previa lleva marca de agua.

## Motion

Tokens en `variables.css` y `src/motion/tokens.ts`, siempre en sincronía:
instant 80ms · fast 150 · base 220 · moderate 300 · slow 450 · cinematic 650 · ambient 20s.
Curvas: `--ease-premium` `cubic-bezier(.22,1,.36,1)` y `--ease-exit` `cubic-bezier(.4,0,1,1)`.

- Reflejo metálico en CTAs públicos, solo en hover o foco y nunca en loop.
- Feedback de presión en `:active` (1px + `scale(.99)`).
- Credencial: el reflejo sigue al tilt existente.
- Nacional: riel de progreso atado al scroll (quieto con reduced motion) y reflejo del
  título de Prime Time atado a la entrada en pantalla. Este último es mejora progresiva: sin
  `animation-timeline` queda estático.

## Superficies rediseñadas

- **Home**: portada "Statement" consolidada por tema (foto en escala de grises con viraje,
  scrim y titular Barlow con degradé glaciar).
- **Afiliación** (`/afiliacion`): composición editorial dividida. A la izquierda el panel
  funcional (precio, CTA, requisitos); a la derecha el panel visual oscuro con la bandera y la
  credencial en vista previa. La credencial existe: es la credencial QR del perfil.
- **Campeonato Nacional** (`/competencias/nacional`): ver abajo.
- **Resto del sitio público**: migración del oro al acento en ~40 hojas. Admin, check-in,
  resultados, récords, Pitbull y credencial conservan el oro como distinción.

## Recorrido del atleta

- **Cuenta**: credencial y Mis tickets en la paleta Argentine Strength (`luxe-palette.css`); el
  modo puerta conserva champagne. La barra lateral muestra el estado de la afiliación, no una
  segunda credencial. Con cupo reservado y afiliación sin acreditar, la credencial no dice
  "Habilitada" y la acción principal es pagar (regla confirmada por el usuario).
- **Checkout**: el medio de pago se elige solo en "Cómo pagás"; el resumen lo repite como dato o,
  con varios medios, como lista de precios. En la orden abierta, "Ver datos de transferencia" es la
  única acción principal.
- **Afiliación**: titulares de sección en Barlow; numeración solo en "Cómo funciona".
- **Login y Gracias**: el panel fotográfico usa acento fijo celeste; Gracias usa tokens del tema.

Pendiente: en el sitio público en claro, `--color-brand-celeste` resuelve al celeste de marca
(~2:1 sobre ice white) y se usa como color de texto en cientos de reglas. Los enlaces del checkout
ya usan el acento; el arreglo global (redefinir el token en claro) necesita una pasada propia.

## Campeonato Nacional

- Página lazy `src/pages/NationalChampionshipPage.jsx` con CSS propio
  (`src/styles/pages/national.css`): portada, manifiesto, El camino al Nacional, Prime Time,
  datos de la edición, historial (cuando haya ediciones terminadas), FAQ y cierre.
- Datos: `src/data/nationalChampionship.js`. **Para una edición nueva o una confirmación, se
  edita este archivo; la página no se toca.** `null` significa "no confirmado" y se muestra
  "A confirmar".
- Estado: `src/services/nationalChampionshipService.js` deriva la fase (convocatoria,
  inscripción abierta o cerrada, en curso, finalizada, resultados) solo de las fechas cargadas.
  "Inscribirme" aparece cuando `registration.eventSlug` apunta a un evento del calendario;
  "Ver resultados" aparece cuando hay `resultsEventSlug`.
- Confirmado hoy (publicación oficial de Maximal en Instagram, 11/09/2026): existe el Nacional
  2027, se clasifica por Totales Mínimos según categoría de peso, y Prime Time es la tanda de
  los mejores Open clasificados por ranking DOTS, sin ser una categoría aparte.
- Pendiente de confirmar: fechas, sede, ventana de inscripción, tabla de Totales Mínimos,
  competencias clasificatorias, cupo de Prime Time, costos y si la afiliación es requisito
  (el copy dice que se confirma con la convocatoria).
- Acceso: menú Competencia (fijo junto al Calendario), drawer mobile, footer y sitemap.

## Assets y licencias

`src/assets/atmosphere/`: texturas de ambiente aportadas por el usuario (seda, knurl, manga,
mapa, bandera, magnesio, peso muerto), con masters de 1600px. Las variantes AVIF/WebP se generan con
`node scripts/generate-atmosphere-images.mjs`. Se excluyeron las fotos de atletas aportadas
(meet en blanco y negro con remeras "King of the Platform") porque no son de PLU. El peso
muerto en B/N se sumó después como ambiente, por decisión del usuario (05/12/2026), solo en la
404. Para mostrar atletas identificables hacen falta fotos oficiales de PLU Argentina con permiso.

## Verificación

- Render real con Playwright en 320, 390, 768, 1024, 1440 y 1920, en dark y light, sin
  overflow horizontal. Recorrido de teclado con foco visible, targets de 44px y
  `prefers-reduced-motion` en el Nacional.
- `npm run lint` (sin errores; las warnings son previas), `npm run test:unit`,
  `npm run test:storybook` y `npm run build`.

## Convivencia con `feat/seguridad-eventos`

La rama no incluye ni parte de seguridad-eventos. Ambas tocan algunos archivos, así que al
integrarlas se esperan conflictos de texto (no de lógica) en `src/App.jsx` (dos líneas de
registro de vista), `src/i18n/locales/{es,en}.js` (claves `meta.pages.national` y
`nav.national*`, lejos de los bloques de seguridad), `src/styles/pages/auth.css` (seguridad solo
agrega al final) y en las hojas de componentes donde se migró el oro. Se recomienda integrar
primero seguridad-eventos en `dev` y después rebasar esta rama.
