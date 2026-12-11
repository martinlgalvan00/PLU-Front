import { CanvasTexture, NoColorSpace, PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { createFlagRig, FLAG_H, FLAG_W, LOOP, SEGMENTS, STILL_SECOND } from './nationalFlagCloth.js'

/**
 * Bandera argentina en seda, en vivo, sobre las capas de la portada del Nacional.
 *
 * La tela, el mástil, la composición y los shaders viven en nationalFlagCloth.js,
 * compartidos con el render del cuadro quieto (`national-flag-*.webp`): el
 * cuadro es el primer frame de esta escena, así el cambio no se nota. Acá queda
 * lo que solo existe en vivo: viento, brisa, himno, puntero, scroll y la
 * calidad según el equipo. Por frame solo cambian uniforms.
 * - El viento arranca desde la calma: la tela parte quieta (idéntica al cuadro
 *   quieto) y gana velocidad en ~2 s, así el fundido de uno a otra no muestra
 *   dos banderas desfasadas.
 * - Brisa: una variación lenta y no periódica de velocidad y amplitud, más una
 *   onda corta con frecuencia no entera. El ciclo de 8 s deja de leerse como
 *   loop. Todo eso nace en 0 con el arranque: no altera el primer frame.
 * - En pantallas de 120/144 Hz se dibuja un cuadro de cada dos: la tela lenta
 *   no gana nada y la GPU trabaja la mitad.
 * - Fondo transparente: la bandera se compone sobre la luz y el número de la
 *   portada; el mástil se pierde hacia abajo por alpha.
 * - Respuesta ambiental: el puntero (solo con mouse) y el scroll inclinan la
 *   bandera unos grados, suavizados. Sin scroll hijacking. Mover el puntero
 *   rápido sopla viento sobre la tela.
 * - Ráfaga de bienvenida: una vez, al cobrar vida, la tela se despliega y se
 *   calma (WELCOME_*).
 * - Himno: mientras suena, su nivel real sopla más viento sobre la tela
 *   (ondas más amplias y algo más rápidas) y sus graves encienden el Sol de
 *   Mayo con sus 32 rayos. Sin audio el valor es 0 y la escena es la de siempre:
 *   el cuadro quieto sigue coincidiendo con el primer frame.
 * - `dispose()` libera geometría, material, textura y el contexto WebGL.
 *
 * Coordenadas: el cuadro es siempre 16:9 (apaisado) o 9:16 (vertical), igual
 * que el cuadro quieto, así la composición no depende del tamaño de la sección.
 */

const TEXTURE_WIDTH = { high: 2400, mid: 1600, low: 1024 }
// `floor` solo lo alcanza el ajuste automático: la tela sigue moviéndose con
// menos píxeles en vez de quedarse quieta.
const MAX_PIXEL_RATIO = { high: 1.75, mid: 1.25, low: 1, floor: 0.75 }
const QUALITY_STEPS = ['high', 'mid', 'low', 'floor']
// Ajuste automático: cada tantos cuadros dibujados se mira el promedio y, si
// la tela va por debajo de ~40 fps, se baja un escalón. Nunca sube ni se apaga.
const GOVERNOR_FRAMES = 90
const GOVERNOR_SLOW_MS = 25
// Por debajo de esto entre cuadros no se dibuja: a 120 Hz queda en 60 fps y a
// 144 Hz en 72; a 60, 75 y 90 Hz se dibujan todos (el margen evita saltear
// cuadros por el jitter del vsync).
const MIN_FRAME_MS = 10

// Respuesta al himno: cuánto más amplia y más rápida se vuelve la onda con
// viento pleno, y cuánto se abre la luz de escenario.
const GUST_AMPLITUDE = 0.6
const GUST_SPEED = 0.55
// Ráfaga de bienvenida: cuando la tela ya ganó viento, una ráfaga la despliega
// y se calma. Una sola vez por escena (segundos de vida: sube y baja).
const WELCOME_PEAK = 0.85
const WELCOME_RISE = [1.4, 2.6]
const WELCOME_FALL = [3.6, 7.5]
// El puntero sopla: pantallas por segundo de movimiento → viento (0..1).
const POINTER_WIND = 0.35
const POINTER_WIND_DECAY = 1.4
// Tope: con más, la punta se dobla sobre sí misma y la tela parece de goma.
const POINTER_WIND_MAX = 0.75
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
 * @param {boolean} [options.adaptive]  Baja la resolución sola si el equipo no
 *   sostiene los cuadros, en vez de depender de que la apaguen desde afuera.
 */
export async function createNationalFlagScene({
  stage,
  flagUrl,
  layout,
  tier,
  pointer,
  getAudio,
  onLost,
  adaptive = false,
}) {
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

  const rig = createFlagRig({ texture, layout, segments: SEGMENTS[level] })
  const { composition, uniforms, group } = rig
  const scene = new Scene()
  scene.add(group)
  const camera = new PerspectiveCamera(composition.fov, layout === 'portrait' ? 9 / 16 : 16 / 9, 0.1, 50)
  let meshLevel = level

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
  // Viento del puntero (0..1) y su último registro, para medir la velocidad.
  let pointerWind = 0
  let lastPointer = null
  // Muestra de fluidez para el ajuste automático.
  let sampleMs = 0
  let sampleFrames = 0

  function applyPose() {
    group.rotation.set(base[0] + look.y * 0.05, base[1] + look.x * 0.09, base[2])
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
    const elapsed = now - last
    const delta = Math.min(0.05, elapsed / 1000)
    last = now
    life += delta
    // El primer segundo (carga de three, compilación del shader) no cuenta.
    if (adaptive && life > 1) govern(elapsed)
    // El viento sigue al himno con inercia: sube en un golpe de bronces y
    // tarda en calmarse, como una ráfaga real.
    const audio = getAudio?.()
    const anthemGust = audio ? Math.min(1, audio.level * 0.6 + audio.bass * 0.6) : 0
    const welcome =
      WELCOME_PEAK * smoothstep(...WELCOME_RISE, life) * (1 - smoothstep(...WELCOME_FALL, life))
    pointerWind *= Math.exp(-delta * POINTER_WIND_DECAY)
    const gustTarget = Math.max(anthemGust, welcome, pointerWind)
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
    // Fuera de pantalla no se acumula viento para cuando vuelva.
    if (!running) return
    if (pointer) pointerAt = { x: event.clientX, y: event.clientY }
    const now = event.timeStamp || performance.now()
    if (lastPointer && now > lastPointer.t) {
      const travel = Math.hypot(event.clientX - lastPointer.x, event.clientY - lastPointer.y)
      const screensPerSecond = travel / (window.innerWidth || 1) / ((now - lastPointer.t) / 1000)
      pointerWind = Math.max(pointerWind, Math.min(POINTER_WIND_MAX, screensPerSecond * POINTER_WIND))
    }
    lastPointer = { x: event.clientX, y: event.clientY, t: now }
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

  /** Cambia resolución y malla sin rehacer la escena (no vuelve al cuadro quieto). */
  function applyQuality(next) {
    if (!MAX_PIXEL_RATIO[next] || next === pixelLevel) return
    pixelLevel = next
    const segments = SEGMENTS[next] ?? SEGMENTS.low
    if (segments !== SEGMENTS[meshLevel]) {
      rig.setSegments(segments)
      meshLevel = SEGMENTS[next] ? next : 'low'
    }
    resize()
  }

  function govern(elapsed) {
    sampleMs += elapsed
    sampleFrames += 1
    if (sampleFrames < GOVERNOR_FRAMES) return
    const mean = sampleMs / sampleFrames
    sampleMs = 0
    sampleFrames = 0
    const index = QUALITY_STEPS.indexOf(pixelLevel)
    if (mean > GOVERNOR_SLOW_MS && index < QUALITY_STEPS.length - 1) {
      applyQuality(QUALITY_STEPS[index + 1])
    }
  }

  /**
   * El nivel del equipo se mide en vivo los primeros segundos (MotionProvider).
   * Se ajusta resolución y malla en el lugar: rehacer la escena volvía a
   * mostrar el cuadro quieto y la tela saltaba al primer frame.
   */
  function setTier(next) {
    // Solo baja: si el ajuste automático ya bajó más, no lo deshace.
    if (QUALITY_STEPS.indexOf(next) > QUALITY_STEPS.indexOf(pixelLevel)) applyQuality(next)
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
    rig.dispose()
    texture.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    renderer.domElement.remove()
  }

  renderer.domElement.addEventListener('webglcontextlost', onContextLost)
  // Con mouse además inclina la bandera; con el dedo solo sopla.
  window.addEventListener('pointermove', onPointer, { passive: true })

  stage.append(renderer.domElement)
  resize()

  return { play, pause, resize, setScroll, setTier, dispose }
}
