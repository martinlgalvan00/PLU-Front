import {
  CanvasTexture,
  DoubleSide,
  Mesh,
  NoColorSpace,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'

/**
 * Bandera argentina en seda, en vivo, sobre las capas de la portada del Nacional.
 *
 * Misma composición y misma tela que el cuadro quieto (`national-flag-*.webp`,
 * renderizado con scripts/national-flag/scene.js): el cuadro es el primer
 * frame de esta escena, así el cambio de uno a otra no se nota.
 *
 * - La tela es un plano cuyo desplazamiento vive en el vertex shader: por
 *   frame solo cambian uniforms. Movimiento lento, sin sacudidas.
 * - El viento arranca desde la calma: la tela parte quieta (idéntica al cuadro
 *   quieto) y gana velocidad en ~2 s, así el fundido de uno a otra no muestra
 *   dos banderas desfasadas.
 * - Brisa: una variación lenta y no periódica de velocidad y amplitud, más una
 *   onda corta con frecuencia no entera. El ciclo de 8 s deja de leerse como
 *   loop. Todo eso nace en 0 con el arranque: no altera el primer frame.
 * - En pantallas de 120/144 Hz se dibuja un cuadro de cada dos: la tela lenta
 *   no gana nada y la GPU trabaja la mitad.
 * - Fondo transparente: la bandera se compone sobre la luz, los discos y el
 *   número de la portada; el asta se funde con el fondo por alpha.
 * - Respuesta ambiental: el puntero (solo con mouse) y el scroll inclinan la
 *   bandera unos grados, suavizados. Sin scroll hijacking.
 * - Himno: mientras suena, su nivel real sopla más viento sobre la tela
 *   (ondas más amplias y algo más rápidas) y sus graves encienden el Sol de
 *   Mayo con sus 32 rayos. Sin audio el valor es 0 y la escena es la de siempre:
 *   el cuadro quieto sigue coincidiendo con el primer frame.
 * - `dispose()` libera geometría, material, textura y el contexto WebGL.
 *
 * Coordenadas: el cuadro es siempre 16:9 (apaisado) o 9:16 (vertical), igual
 * que el cuadro quieto, así la composición no depende del tamaño de la sección.
 */

const FLAG_W = 1.6
const FLAG_H = 1.0

// Más segmentos = pliegues más finos. Por nivel de equipo.
const SEGMENTS = {
  high: [200, 125],
  mid: [130, 82],
  low: [90, 56],
}
const TEXTURE_WIDTH = { high: 2400, mid: 1600, low: 1024 }
const MAX_PIXEL_RATIO = { high: 1.75, mid: 1.25, low: 1 }
// Por debajo de esto entre cuadros no se dibuja: a 120 Hz queda en 60 fps y a
// 144 Hz en 72; a 60, 75 y 90 Hz se dibujan todos (el margen evita saltear
// cuadros por el jitter del vsync).
const MIN_FRAME_MS = 10

const COMPOSITION = {
  // La tela entra entera, con el extremo libre (lo que más flamea) dentro de
  // cuadro y aire a la derecha; el asta se funde antes de llegar al texto.
  landscape: {
    fov: 28,
    camera: [0, -0.25, 3.3],
    target: [0.2, 0.05, 0],
    flag: { position: [0.84, 0.02, 0], rotation: [0.14, -0.34, 0.07], scale: 0.84 },
    spot: [0.86, 0.05],
    spotRadius: 1.15,
  },
  // En un teléfono el escenario 9:16 se recorta a los costados: la bandera
  // termina antes del 90% del ancho para que el extremo libre se vea.
  portrait: {
    fov: 30,
    camera: [0, 0, 3.6],
    target: [0, 0.35, 0],
    flag: { position: [-0.05, 1.0, 0], rotation: [0.15, -0.36, 0.1], scale: 0.52 },
    spot: [-0.02, 1.0],
    spotRadius: 0.9,
  },
}

// Ciclo largo: las ondas son periódicas, así que el tiempo puede crecer sin
// saltos visibles y sin perder precisión en el shader.
const LOOP = 8
// Segundo del ciclo con el que se renderizó el cuadro quieto (scripts/national-flag).
const STILL_SECOND = 2.7
// Respuesta al himno: cuánto más amplia y más rápida se vuelve la onda con
// viento pleno, y cuánto se abre la luz de escenario.
const GUST_AMPLITUDE = 0.45
const GUST_SPEED = 0.5
const GUST_SPOT = 0.12
// Arranque del viento (s) y alcance de la brisa sobre amplitud y velocidad.
const WIND_IN = 2.2
const BREEZE_AMPLITUDE = 0.14
const BREEZE_SPEED = 0.16
// Velocidad de la onda corta, en ciclos por segundo: no es múltiplo del ciclo
// de 8 s, así el dibujo de la tela nunca se repite igual.
const RIPPLE_RATE = 0.29
const TAU = Math.PI * 2

/** Brisa lenta en -1..1: tres senos de períodos no conmensurables. */
function breezeAt(seconds) {
  return (
    0.55 * Math.sin(seconds * 0.23) +
    0.3 * Math.sin(seconds * 0.41 + 1.7) +
    0.15 * Math.sin(seconds * 0.67 + 0.4)
  )
}

function smoothstep(edge0, edge1, value) {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uLoop;
  uniform float uGust;
  uniform float uBreeze;
  uniform float uRipple;
  uniform float uPhase;
  uniform vec2 uSize;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vDepth;

  const float TAU = 6.28318530718;

  vec3 cloth(vec2 uv) {
    float x = uv.x;
    float y = uv.y;
    float t = uTime / uLoop;
    float amp = (0.02 + 0.27 * pow(x, 1.05)) * (1.0 + uGust + uBreeze);
    float w = 0.60 * sin(TAU * (1.55 * x - 2.0 * t) + 0.9 * y)
            + 0.30 * sin(TAU * (3.1 * x + 0.45 * y - 3.0 * t) + 1.1)
            + 0.22 * sin(TAU * (0.7 * x - 1.1 * y - 1.0 * t) + 2.3)
            + 0.10 * sin(TAU * (5.2 * x - 0.6 * y - 5.0 * t) + 0.4);
    // Brisa: una onda corta fuera del ciclo y un aleteo que crece hacia el
    // extremo libre. uPhase da la vuelta en TAU; 3.0 * uPhase también, sin salto.
    w += uRipple * (0.14 * sin(TAU * (2.35 * x + 0.35 * y) - uPhase)
                  + 0.08 * x * x * sin(TAU * (6.4 * x - 0.5 * y) - 3.0 * uPhase + 0.7));
    float z = amp * w;
    float dy = -0.06 * pow(x, 1.5) + 0.03 * x * sin(TAU * (1.0 * x - 2.0 * t) + 0.5);
    float dx = -0.22 * x * amp * w * w;
    return vec3((x - 0.5) * uSize.x + dx, (y - 0.5) * uSize.y + dy, z);
  }

  void main() {
    vUv = uv;
    float e = 0.0025;
    vec3 p = cloth(uv);
    vec3 px = cloth(uv + vec2(e, 0.0));
    vec3 py = cloth(uv + vec2(0.0, e));
    vec3 n = normalize(cross(px - p, py - p));
    vNormal = normalize(mat3(modelMatrix) * n);
    vec4 world = modelMatrix * vec4(p, 1.0);
    vWorld = world.xyz;
    vDepth = p.z;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`

const fragmentShader = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uKey;
  uniform vec3 uFill;
  uniform vec2 uSpot;
  uniform float uSpotRadius;
  uniform float uSun;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vDepth;

  vec3 aces(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }

  void main() {
    vec3 base = pow(texture2D(uMap, vUv).rgb, vec3(2.2));

    // Trama del tejido: apenas modula la luz y se desvanece con la distancia
    // (fwidth) para no generar muaré.
    vec2 weaveUv = vUv * vec2(760.0, 475.0);
    float aa = 1.0 - smoothstep(0.28, 0.8, fwidth(weaveUv.x));
    float weave = sin(weaveUv.x * 6.2831853) * sin(weaveUv.y * 6.2831853);
    base *= 1.0 + weave * 0.045 * aa;

    vec3 n = normalize(vNormal);
    if (!gl_FrontFacing) n = -n;
    vec3 v = normalize(cameraPosition - vWorld);
    vec3 l = normalize(uKey);

    // Seda: difusa envolvente, brillo satinado y borde que se ilumina de costado.
    float wrap = max((dot(n, l) + 0.12) / 1.12, 0.0);
    vec3 h = normalize(l + v);
    float satin = pow(max(dot(n, h), 0.0), 16.0) * 0.26;
    float fresnel = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    float fill = max(dot(n, normalize(uFill)), 0.0);

    vec3 color = base * (0.02 + 1.25 * wrap)
               + vec3(1.0, 0.98, 0.95) * satin
               + base * fill * 0.12
               + vec3(0.46, 0.75, 0.92) * fresnel * 0.07;

    // Los pliegues hondos quedan en sombra.
    color *= mix(0.32, 1.0, smoothstep(-0.22, 0.08, vDepth));

    // Luz de escenario: la bandera sale de la oscuridad.
    float spot = 1.0 - smoothstep(0.0, uSpotRadius, distance(vWorld.xy, uSpot));
    color *= mix(0.08, 1.0, pow(spot, 1.4));

    // Sol de Mayo encendido por los graves del himno: un núcleo cálido y sus
    // 32 rayos, sobre la tela (se pliega con ella). En 0 no suma nada.
    if (uSun > 0.001) {
      vec2 sunUv = (vUv - 0.5) * vec2(1.6, 1.0);
      float d = length(sunUv);
      float core = exp(-pow(d / 0.1, 2.0));
      float rays = pow(0.5 + 0.5 * cos(32.0 * atan(sunUv.y, sunUv.x)), 6.0)
                 * smoothstep(0.2, 0.1, d) * smoothstep(0.06, 0.1, d);
      color += vec3(1.0, 0.74, 0.32) * (core * 0.5 + rays * 0.32) * uSun;
    }
    vec3 graded = pow(aces(color * 1.15), vec3(1.0 / 2.2));

    // El asta se funde con la portada por alpha, sin borde recto a la vista.
    float hoist = smoothstep(0.0, 0.42, vUv.x);
    gl_FragColor = vec4(graded, hoist * hoist);
  }
`

async function loadFlagTexture(url, width, renderer) {
  const image = new Image()
  image.src = url
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = Math.round(width * (FLAG_H / FLAG_W))
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
  const texture = new CanvasTexture(canvas)
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  texture.colorSpace = NoColorSpace
  return texture
}

/**
 * @param {object} options
 * @param {HTMLElement} options.stage  Contenedor 16:9 o 9:16 donde vive el canvas.
 * @param {string} options.flagUrl     SVG oficial de la bandera.
 * @param {'landscape'|'portrait'} options.layout
 * @param {'high'|'mid'|'low'} options.tier
 * @param {boolean} options.pointer    Habilita la respuesta al puntero (mouse).
 * @param {() => ({level: number, bass: number} | undefined)} [options.getAudio]
 *   Nivel del himno (0..1) por frame; sin audio, la escena no cambia.
 * @param {() => void} options.onLost  Se llama si el navegador pierde el contexto.
 */
export async function createNationalFlagScene({
  stage,
  flagUrl,
  layout,
  tier,
  pointer,
  getAudio,
  onLost,
}) {
  const composition = COMPOSITION[layout] ?? COMPOSITION.landscape
  const level = SEGMENTS[tier] ? tier : 'mid'

  let pixelLevel = level
  const renderer = new WebGLRenderer({
    alpha: true,
    antialias: level !== 'low',
    // Es un fondo: la GPU integrada alcanza y no despierta la dedicada
    // (batería, calor, y el salto de GPU en laptops con dos).
    powerPreference: 'low-power',
    premultipliedAlpha: false,
  })
  renderer.setClearColor(0x000000, 0)
  renderer.domElement.className = 'national-flag__canvas'
  renderer.domElement.setAttribute('aria-hidden', 'true')

  let disposed = false
  let texture
  try {
    texture = await loadFlagTexture(flagUrl, TEXTURE_WIDTH[level], renderer)
  } catch (error) {
    // Sin textura no hay escena: no dejar el contexto WebGL huérfano.
    renderer.dispose()
    renderer.forceContextLoss()
    throw error
  }

  const scene = new Scene()
  const camera = new PerspectiveCamera(composition.fov, layout === 'portrait' ? 9 / 16 : 16 / 9, 0.1, 50)

  const uniforms = {
    uTime: { value: 0 },
    uLoop: { value: LOOP },
    uGust: { value: 0 },
    uBreeze: { value: 0 },
    uRipple: { value: 0 },
    uPhase: { value: 0 },
    uSun: { value: 0 },
    uSize: { value: new Vector2(FLAG_W, FLAG_H) },
    uMap: { value: texture },
    uKey: { value: new Vector3(-1.0, 0.4, 0.3) },
    uFill: { value: new Vector3(0.8, -0.3, 0.6) },
    uSpot: { value: new Vector2(...composition.spot) },
    uSpotRadius: { value: composition.spotRadius },
  }
  const material = new ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    side: DoubleSide,
    transparent: true,
  })
  const [segX, segY] = SEGMENTS[level]
  const geometry = new PlaneGeometry(1, 1, segX, segY)
  const mesh = new Mesh(geometry, material)
  mesh.position.set(...composition.flag.position)
  mesh.scale.setScalar(composition.flag.scale)
  scene.add(mesh)

  const base = composition.flag.rotation
  const look = { x: 0, y: 0 }
  const target = { x: 0, y: 0 }
  const wind = { gust: 0, sun: 0 }
  let scrollProgress = 0
  let running = false
  let frame = 0
  let last = 0
  // Arranca en el segundo del cuadro quieto: el cambio de uno a otra no se nota.
  let clock = STILL_SECOND
  // Segundos de viento real desde el primer play (arranque y brisa).
  let life = 0
  let phase = 0
  // Último puntero visto; se convierte a coordenadas del escenario una vez por
  // cuadro, no en cada evento.
  let pointerAt = null

  function applyPose() {
    mesh.rotation.set(base[0] + look.y * 0.05, base[1] + look.x * 0.09, base[2])
    camera.position.set(
      composition.camera[0] + look.x * 0.05,
      composition.camera[1] - scrollProgress * 0.12 + look.y * 0.03,
      composition.camera[2],
    )
    camera.lookAt(
      composition.target[0],
      composition.target[1] - scrollProgress * 0.05,
      composition.target[2],
    )
  }

  function draw() {
    applyPose()
    uniforms.uTime.value = clock % LOOP
    renderer.render(scene, camera)
  }

  function tick(now) {
    frame = requestAnimationFrame(tick)
    if (now - last < MIN_FRAME_MS) return
    const delta = Math.min(0.05, (now - last) / 1000)
    last = now
    life += delta
    // El viento sigue al himno con inercia: sube en un golpe de bronces y
    // tarda en calmarse, como una ráfaga real.
    const audio = getAudio?.()
    const gustTarget = audio ? Math.min(1, audio.level * 0.6 + audio.bass * 0.6) : 0
    const sunTarget = audio ? Math.min(1, audio.bass * 1.2) : 0
    wind.gust += (gustTarget - wind.gust) * (1 - Math.exp(-delta * (gustTarget > wind.gust ? 3 : 0.9)))
    wind.sun += (sunTarget - wind.sun) * (1 - Math.exp(-delta * (sunTarget > wind.sun ? 8 : 2.5)))
    uniforms.uGust.value = wind.gust * GUST_AMPLITUDE
    uniforms.uSun.value = wind.sun
    uniforms.uSpotRadius.value = composition.spotRadius * (1 + wind.gust * GUST_SPOT)
    // Desde la calma: en 0 la tela es exactamente el cuadro quieto.
    const calm = smoothstep(0, WIND_IN, life)
    const breeze = breezeAt(life) * calm
    uniforms.uBreeze.value = breeze * BREEZE_AMPLITUDE
    uniforms.uRipple.value = calm
    const speed = calm * (1 + breeze * BREEZE_SPEED) * (1 + wind.gust * GUST_SPEED)
    clock += delta * speed
    phase = (phase + delta * speed * TAU * RIPPLE_RATE) % TAU
    uniforms.uPhase.value = phase
    if (pointerAt) {
      const rect = stage.getBoundingClientRect()
      if (rect.width && rect.height) {
        target.x = ((pointerAt.x - rect.left) / rect.width - 0.5) * 2
        target.y = ((pointerAt.y - rect.top) / rect.height - 0.5) * 2
      }
      pointerAt = null
    }
    // Suaviza la respuesta: la bandera nunca "salta" detrás del puntero.
    const ease = 1 - Math.exp(-delta * 2.4)
    look.x += (target.x - look.x) * ease
    look.y += (target.y - look.y) * ease
    draw()
  }

  function onPointer(event) {
    pointerAt = { x: event.clientX, y: event.clientY }
  }

  function onContextLost(event) {
    event.preventDefault()
    pause()
    onLost?.()
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = stage
    if (!width || !height) return
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO[pixelLevel]))
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    draw()
  }

  function play() {
    if (running || disposed) return
    running = true
    // Un intervalo de cuadro hacia atrás: el primer tick ya dibuja.
    last = performance.now() - 1000 / 60
    frame = requestAnimationFrame(tick)
  }

  function pause() {
    running = false
    cancelAnimationFrame(frame)
  }

  /**
   * El nivel del equipo se mide en vivo los primeros segundos (MotionProvider).
   * Entre 'high' y 'mid' solo cambia la resolución: rehacer la escena volvía
   * a mostrar el cuadro quieto y la tela saltaba al primer frame.
   */
  function setTier(next) {
    if (!MAX_PIXEL_RATIO[next] || next === pixelLevel) return
    pixelLevel = next
    resize()
  }

  /** 0..1: cuánto avanzó el scroll sobre la sección. */
  function setScroll(progress) {
    scrollProgress = Math.min(1, Math.max(0, progress))
    if (!running) draw()
  }

  function dispose() {
    if (disposed) return
    disposed = true
    pause()
    window.removeEventListener('pointermove', onPointer)
    renderer.domElement.removeEventListener('webglcontextlost', onContextLost)
    geometry.dispose()
    material.dispose()
    texture.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    renderer.domElement.remove()
  }

  renderer.domElement.addEventListener('webglcontextlost', onContextLost)
  if (pointer) window.addEventListener('pointermove', onPointer, { passive: true })

  stage.append(renderer.domElement)
  resize()

  return { play, pause, resize, setScroll, setTier, dispose }
}
