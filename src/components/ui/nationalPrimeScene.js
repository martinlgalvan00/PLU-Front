import {
  AdditiveBlending,
  CircleGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Mesh,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  WebGLRenderer,
} from 'three'

/**
 * Prime Time contado en 3D: la selección de la temporada al escenario.
 *
 * Una sola malla instanciada de discos de pesas (el mismo trazo fino de la
 * portada del Nacional) cuenta la escalera con el scroll:
 *   1. Temporada  — una nube de atletas del calendario.
 *   2. Filtro 1   — una línea de luz (el Total Mínimo) barre de abajo hacia
 *                   arriba: quien no llega se apaga y cae; quien llega se
 *                   ordena en su categoría de peso (8 columnas).
 *   3. Filtro 2   — las columnas se funden en una franja ordenada por DOTS (de
 *                   izquierda a derecha, los mejores primero: los doce de
 *                   Prime Time ya se distinguen ahí).
 *   4. Prime Time — los primeros suben al escenario iluminado y el resto queda
 *                   en las gradas.
 *
 * Es una ilustración, no datos: ni la cantidad de discos ni la de columnas
 * representan atletas reales, y la escena no muestra ningún número.
 *
 * Eficiencia: las tres posiciones de cada disco se calculan una vez en la CPU
 * y viajan como atributos; por cuadro solo cambian dos uniforms (progreso y
 * tiempo) y el vertex shader interpola. Un draw call para todos los discos,
 * dos más para la línea y la luz del escenario.
 */

const COUNT = { high: 760, mid: 520 }
const COLUMNS = 8
const PRIME = 12
const QUALIFY_RATE = 0.42
const BOWL_SPACING = 0.11
const BOWL_SPREAD = 0.8 // medio ángulo de cada grada, en radianes
const RANK_LANES = 6
const RANK_WIDTH = 4.4

/** Asientos en gradas frente al escenario: filas en arco que bajan hacia la cámara. */
function buildBowl(count) {
  const seats = []
  for (let row = 0; seats.length < count; row += 1) {
    const radius = 1 + row * 0.12
    const capacity = Math.max(1, Math.floor((radius * BOWL_SPREAD * 2) / BOWL_SPACING))
    const take = Math.min(capacity, count - seats.length)
    for (let slot = 0; slot < take; slot += 1) {
      // Se llena desde el centro hacia los costados: el mejor de la fila, al medio.
      const side = slot % 2 === 0 ? 1 : -1
      const step = Math.ceil(slot / 2)
      const angle = side * step * (BOWL_SPACING / radius)
      seats.push([Math.sin(angle) * radius, -0.2 - row * 0.1, Math.cos(angle) * radius - 1])
    }
  }
  return seats
}
const MAX_PIXEL_RATIO = { high: 1.75, mid: 1.25 }

/** PRNG con semilla: la nube es siempre la misma, en todos los equipos. */
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const smooth = (edge0, edge1, x) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/** Posiciones de cada acto, calculadas una sola vez. */
function buildLayout(count) {
  const random = mulberry32(20270911)
  const athletes = Array.from({ length: count }, () => ({
    cls: Math.floor(random() * COLUMNS),
    qualifies: random() < QUALIFY_RATE,
    dots: random(),
    jitter: random(),
    field: [(random() * 2 - 1) * 2.3, (random() * 2 - 1) * 1.9, (random() * 2 - 1) * 1.1],
  }))

  // Columnas por categoría: cada clasificado apila en la suya.
  const stacks = new Array(COLUMNS).fill(0)
  const qualified = athletes.filter((athlete) => athlete.qualifies)
  for (const athlete of qualified) {
    athlete.stack = stacks[athlete.cls]
    stacks[athlete.cls] += 1
  }
  const tallest = Math.max(...stacks)

  // Ranking: una fila ordenada por DOTS; los primeros PRIME, al escenario.
  const ranked = [...qualified].sort((a, b) => b.dots - a.dots)
  ranked.forEach((athlete, index) => {
    athlete.rank = index
  })
  const bowl = buildBowl(Math.max(0, ranked.length - PRIME))

  const a = new Float32Array(count * 3)
  const b = new Float32Array(count * 3)
  const c = new Float32Array(count * 3)
  const r = new Float32Array(count * 3)
  const rankColumns = Math.max(1, Math.ceil(ranked.length / RANK_LANES))
  const meta = new Float32Array(count * 4)
  athletes.forEach((athlete, index) => {
    const [fx, fy, fz] = athlete.field
    a.set([fx, fy, fz], index * 3)

    if (athlete.qualifies) {
      const column = athlete.cls - (COLUMNS - 1) / 2
      b.set([column * 0.6, (athlete.stack - tallest / 2) * 0.09, 0], index * 3)

      // Ranking DOTS: franja de pocas filas, el mejor arriba a la izquierda;
      // se lee por columnas, como una tabla.
      const rankColumn = Math.floor(athlete.rank / RANK_LANES)
      const lane = athlete.rank % RANK_LANES
      r.set(
        [
          -RANK_WIDTH / 2 + (rankColumns > 1 ? rankColumn / (rankColumns - 1) : 0.5) * RANK_WIDTH,
          ((RANK_LANES - 1) / 2 - lane) * 0.12,
          0,
        ],
        index * 3,
      )

      const prime = athlete.rank < PRIME
      if (prime) {
        // Escenario: un arco corto y levantado, frente a la cámara.
        const slot = athlete.rank - (PRIME - 1) / 2
        c.set([slot * 0.24, 1.05 + Math.cos(slot * 0.32) * 0.06, 0.55 - Math.abs(slot) * 0.04], index * 3)
      } else {
        // El resto del ranking, en gradas frente al escenario: filas en arco
        // ordenadas por DOTS, las mejores más cerca del escenario.
        const [x, y, z] = bowl[athlete.rank - PRIME]
        c.set([x, y, z], index * 3)
      }
      meta.set([1, prime ? 1 : 0, athlete.jitter, athlete.rank / ranked.length], index * 4)
    } else {
      // Quien no llega al Total Mínimo cae fuera de cuadro.
      b.set([fx * 0.9, fy - 2.6, fz - 0.6], index * 3)
      c.set([fx * 0.9, fy - 2.6, fz - 0.6], index * 3)
      r.set([fx * 0.9, fy - 2.6, fz - 0.6], index * 3)
      meta.set([0, 0, athlete.jitter, 1], index * 4)
    }
  })
  return { a, b, c, r, meta }
}

const discVertex = /* glsl */ `
  attribute vec3 aA;
  attribute vec3 aB;
  attribute vec3 aC;
  attribute vec3 aR;
  attribute vec4 aMeta; // califica, prime, azar, ranking
  uniform float uProgress;
  uniform float uTime;
  uniform float uLine;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vLit;
  varying float vPrime;

  float ease(float e0, float e1, float x) {
    float t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
  }

  void main() {
    vUv = uv;
    float qualifies = aMeta.x;
    float prime = aMeta.y;
    float rnd = aMeta.z;

    // Cada disco arranca su viaje con un pequeño desfase: la masa se mueve
    // como una multitud, no como un bloque.
    float passed = step(aA.y, uLine);
    // Los tiempos siguen los actos de la escalera (NationalPrimeStage):
    // temporada < 0.4, filtro 2 hasta 0.72, Prime Time después.
    float t1 = ease(0.16 + rnd * 0.08, 0.34 + rnd * 0.08, uProgress);
    float tR = ease(0.46 + rnd * 0.06, 0.6 + rnd * 0.06, uProgress);
    float t2 = ease(0.74 + rnd * 0.03, 0.88 + rnd * 0.03, uProgress);
    float t3 = ease(0.74, 0.9, uProgress) * prime;

    vec3 pos = mix(aA, aB, t1);
    pos = mix(pos, aR, tR * qualifies);
    pos = mix(pos, aC, t2 * qualifies + t1 * (1.0 - qualifies));

    // Respiración mínima: la nube está viva, nunca quieta del todo.
    float drift = 1.0 - t1;
    pos.x += sin(uTime * 0.35 + rnd * 40.0) * 0.05 * drift;
    pos.y += cos(uTime * 0.3 + rnd * 25.0) * 0.04 * drift;

    // Quien no llega se apaga cuando la línea lo pasa y termina de caer.
    float gone = (1.0 - qualifies) * max(passed * 0.65, t1);
    vAlpha = mix(0.5, 1.0, qualifies * passed) * (1.0 - gone);
    vAlpha *= 1.0 - (1.0 - prime) * qualifies * ease(0.74, 0.9, uProgress) * 0.78;
    vLit = qualifies * max(passed, t1);
    // En el ranking los doce ya se distinguen; en el escenario, del todo.
    vPrime = max(t3, prime * tR * (1.0 - t2) * 0.9);

    // Cada disco gira apenas sobre sí mismo y crece al subir al escenario.
    float angle = rnd * 6.2831 + uTime * 0.2 * (1.0 - t1);
    float tilt = 0.35 * (1.0 - t2);
    vec3 local = position * (1.0 + t3 * 0.55);
    local = vec3(local.x * cos(angle) - local.y * sin(angle), local.x * sin(angle) + local.y * cos(angle), local.z);
    local = vec3(local.x, local.y * cos(tilt), local.y * sin(tilt));

    gl_Position = projectionMatrix * viewMatrix * vec4(pos + local, 1.0);
  }
`

const discFragment = /* glsl */ `
  uniform vec3 uIdle;
  uniform vec3 uLitColor;
  uniform vec3 uPrimeColor;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vLit;
  varying float vPrime;

  void main() {
    // Un disco de pesas en trazo fino: aro exterior, aro interior y buje.
    float d = length(vUv - 0.5) * 2.0;
    float aa = fwidth(d) * 1.2;
    float outer = smoothstep(1.0, 1.0 - aa, d) * smoothstep(0.8 - aa, 0.8, d);
    float inner = smoothstep(0.62, 0.62 - aa, d) * smoothstep(0.52 - aa, 0.52, d);
    float hub = smoothstep(0.2, 0.2 - aa, d);
    float body = smoothstep(1.0, 1.0 - aa, d) * 0.12;
    float shape = max(max(outer, inner * 0.8), max(hub, body));
    if (shape < 0.01) discard;

    vec3 color = mix(uIdle, uLitColor, vLit);
    color = mix(color, uPrimeColor, vPrime);
    float glow = 1.0 + vPrime * 0.6;
    gl_FragColor = vec4(color * glow, shape * vAlpha);
  }
`

const lineFragment = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uColor;
  varying vec2 vUv;
  void main() {
    // Línea del Total Mínimo: un filo de luz con halo vertical, más intensa al centro.
    float core = exp(-pow((vUv.y - 0.5) * 22.0, 2.0));
    float halo = exp(-pow((vUv.y - 0.5) * 5.0, 2.0)) * 0.25;
    float edges = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
    gl_FragColor = vec4(uColor, (core + halo) * edges * uOpacity);
  }
`

const coneFragment = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uColor;
  varying vec2 vUv;
  void main() {
    // Haz cenital: nace angosto arriba y se abre hasta apoyar su borde en la
    // fila de los doce (el borde inferior del plano). Más intenso abajo, donde
    // ilumina el escenario, y sin silueta dura a los costados.
    // "half" es palabra reservada en GLSL ES: ANGLE (Chrome en Windows) no compila.
    float halfWidth = mix(0.46, 0.08, vUv.y);
    float beam = smoothstep(halfWidth, halfWidth * 0.35, abs(vUv.x - 0.5));
    float fall = pow(1.0 - vUv.y, 1.6) * smoothstep(0.0, 0.06, vUv.y);
    gl_FragColor = vec4(uColor, beam * fall * 0.22 * uOpacity);
  }
`

const passVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

/**
 * @param {object} options
 * @param {HTMLElement} options.stage  Contenedor del canvas (ocupa la pantalla fija).
 * @param {'high'|'mid'} options.tier
 * @param {boolean} options.pointer    Respuesta al puntero (solo mouse).
 * @param {() => void} options.onLost
 */
export function createNationalPrimeScene({ stage, tier, pointer, onLost }) {
  const level = COUNT[tier] ? tier : 'mid'
  const count = COUNT[level]

  const renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' })
  renderer.setClearColor(0x000000, 0)
  renderer.domElement.className = 'national-prime-stage__canvas'
  renderer.domElement.setAttribute('aria-hidden', 'true')

  const scene = new Scene()
  const camera = new PerspectiveCamera(34, 16 / 9, 0.1, 40)

  // Discos.
  const layout = buildLayout(count)
  const geometry = new CircleGeometry(0.055, 32)
  geometry.setAttribute('aA', new InstancedBufferAttribute(layout.a, 3))
  geometry.setAttribute('aB', new InstancedBufferAttribute(layout.b, 3))
  geometry.setAttribute('aC', new InstancedBufferAttribute(layout.c, 3))
  geometry.setAttribute('aR', new InstancedBufferAttribute(layout.r, 3))
  geometry.setAttribute('aMeta', new InstancedBufferAttribute(layout.meta, 4))
  const discUniforms = {
    uProgress: { value: 0 },
    uTime: { value: 0 },
    uLine: { value: -2 },
    uIdle: { value: [0.48, 0.55, 0.63] },
    uLitColor: { value: [0.45, 0.74, 0.93] },
    uPrimeColor: { value: [0.93, 0.97, 1.0] },
  }
  const discMaterial = new ShaderMaterial({
    uniforms: discUniforms,
    vertexShader: discVertex,
    fragmentShader: discFragment,
    transparent: true,
    depthWrite: false,
  })
  const discs = new InstancedMesh(geometry, discMaterial, count)
  // La posición vive en los atributos: la matriz de instancia queda en identidad.
  const identity = new Object3D()
  identity.updateMatrix()
  for (let index = 0; index < count; index += 1) discs.setMatrixAt(index, identity.matrix)
  discs.frustumCulled = false
  scene.add(discs)

  // Línea del Total Mínimo.
  const lineUniforms = { uOpacity: { value: 0 }, uColor: { value: [0.55, 0.82, 1.0] } }
  const lineMaterial = new ShaderMaterial({
    uniforms: lineUniforms,
    vertexShader: passVertex,
    fragmentShader: lineFragment,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
  const line = new Mesh(new PlaneGeometry(6, 0.5), lineMaterial)
  scene.add(line)

  // Luz del escenario de Prime Time.
  const coneUniforms = { uOpacity: { value: 0 }, uColor: { value: [0.45, 0.74, 1.0] } }
  const coneMaterial = new ShaderMaterial({
    uniforms: coneUniforms,
    vertexShader: passVertex,
    fragmentShader: coneFragment,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })
  // El borde inferior del haz queda justo debajo de la fila de los doce
  // (y ≈ 1.05, ver buildLayout): la luz cae sobre ellos, no flota encima.
  const cone = new Mesh(new PlaneGeometry(3.2, 3.2), coneMaterial)
  cone.position.set(0, 0.9 + 1.6, 0.3)
  scene.add(cone)

  let progress = 0
  let shown = 0
  let running = false
  let disposed = false
  let frame = 0
  let last = 0
  let clock = 0
  const look = { x: 0, y: 0 }
  const target = { x: 0, y: 0 }

  function pose() {
    // La cámara acompaña la historia: abierta en la temporada, más cerca de
    // las columnas y, al final, subiendo al escenario.
    const focus = smooth(0.72, 0.95, shown)
    // Al final la cámara sube un poco: las gradas se ven desde arriba, como
    // desde la tribuna, y el escenario queda en el centro del cuadro.
    const z = 7.2 - smooth(0.15, 0.45, shown) * 0.6 - focus * 1.6
    const y = focus * 1.5
    camera.position.set(look.x * 0.25, y + look.y * 0.15, z)
    camera.lookAt(0, focus * 0.5, 0)
  }

  function draw() {
    // El progreso se suaviza: un tirón de la rueda del mouse no hace saltar la escena.
    discUniforms.uProgress.value = shown
    discUniforms.uTime.value = clock
    const sweep = smooth(0.06, 0.3, shown)
    discUniforms.uLine.value = -1.8 + sweep * 3.6
    line.position.y = discUniforms.uLine.value
    lineUniforms.uOpacity.value = smooth(0.04, 0.09, shown) * (1 - smooth(0.28, 0.36, shown))
    coneUniforms.uOpacity.value = smooth(0.76, 0.94, shown)
    pose()
    renderer.render(scene, camera)
  }

  function tick(now) {
    frame = requestAnimationFrame(tick)
    const delta = Math.min(0.05, (now - last) / 1000)
    last = now
    clock += delta
    shown += (progress - shown) * (1 - Math.exp(-delta * 6))
    const ease = 1 - Math.exp(-delta * 2.4)
    look.x += (target.x - look.x) * ease
    look.y += (target.y - look.y) * ease
    draw()
  }

  function onPointer(event) {
    target.x = (event.clientX / window.innerWidth - 0.5) * 2
    target.y = (event.clientY / window.innerHeight - 0.5) * -2
  }

  function onContextLost(event) {
    event.preventDefault()
    pause()
    onLost?.()
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = stage
    if (!width || !height) return
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO[level]))
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    // En vertical la historia es más angosta: se abre el plano para que entre.
    camera.fov = width < height ? 52 : 34
    camera.updateProjectionMatrix()
    draw()
  }

  function play() {
    if (running || disposed) return
    running = true
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }

  function pause() {
    running = false
    cancelAnimationFrame(frame)
  }

  /** 0..1: avance del scroll sobre la escalera. */
  function setProgress(value) {
    progress = Math.min(1, Math.max(0, value))
    if (!running) {
      shown = progress
      draw()
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    pause()
    window.removeEventListener('pointermove', onPointer)
    renderer.domElement.removeEventListener('webglcontextlost', onContextLost)
    geometry.dispose()
    discMaterial.dispose()
    line.geometry.dispose()
    lineMaterial.dispose()
    cone.geometry.dispose()
    coneMaterial.dispose()
    discs.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    renderer.domElement.remove()
  }

  renderer.domElement.addEventListener('webglcontextlost', onContextLost)
  if (pointer) window.addEventListener('pointermove', onPointer, { passive: true })
  stage.append(renderer.domElement)
  resize()

  return { play, pause, resize, setProgress, dispose }
}
