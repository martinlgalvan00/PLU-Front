import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  PerspectiveCamera,
  Points,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'

/**
 * Magnesio en suspensión — cierre del footer (PLU ARG)
 *
 * Una corriente de polvo de magnesio que sube en diagonal por la derecha del
 * cierre, la misma composición que la foto estática que reemplaza (y que sigue
 * de fallback sin WebGL o con "reducir movimiento").
 *
 * - Entrada one-shot: el polvo sale de un punto, como una palmada de magnesio,
 *   y se acomoda en la corriente.
 * - Después la corriente fluye lento y el puntero aparta el polvo a su paso.
 *   Es la excepción pedida por el usuario a "sin loops decorativos": corre solo
 *   mientras el cierre está en pantalla y la pestaña visible (`play`/`pause`).
 * - Todo el movimiento vive en el shader: por frame solo cambian uniforms.
 * - `dispose()` libera geometría, material y el contexto WebGL.
 *
 * Coordenadas: la curva y el polvo ambiente se definen normalizados
 * (-1..1 en cada eje del cuadro) y el shader los escala con `uHalf`, así un
 * resize no regenera geometría.
 */

const REVEAL_MS = 2400
const CAMERA_Z = 5
const FOV = 45

// Curvas (Bézier cúbica, normalizada). Apaisado: de abajo al centro hacia
// arriba a la derecha, lejos del texto. Vertical (teléfono): un arco en la
// esquina superior derecha, por encima del titular.
const CURVE_WIDE = [
  [-0.05, -1.2, 0],
  [0.35, -0.35, 0.6],
  [0.55, 0.5, -0.4],
  [1.2, 1.25, 0],
]
const CURVE_NARROW = [
  [-0.35, 1.3, 0],
  [0.25, 0.75, 0.5],
  [0.75, 0.55, -0.3],
  [1.35, -0.15, 0],
]

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uReveal;
  uniform float uPixelRatio;
  uniform float uSize;
  uniform vec2 uHalf;
  uniform vec3 uP0;
  uniform vec3 uP1;
  uniform vec3 uP2;
  uniform vec3 uP3;
  uniform vec3 uOrigin;
  uniform vec2 uPointer;
  uniform float uPointerStrength;

  attribute vec4 aSeed;   // x: posición en la curva, y: fase, z: tamaño, w: 1 corriente / 0 ambiente
  attribute vec3 aOffset; // desvío gaussiano alrededor de la curva

  varying float vAlpha;
  varying float vBlur;
  varying float vTint;

  vec3 bezier(float t) {
    float it = 1.0 - t;
    return it * it * it * uP0 + 3.0 * it * it * t * uP1 + 3.0 * it * t * t * uP2 + t * t * t * uP3;
  }

  void main() {
    float phase = aSeed.y;
    vec3 pos;
    float alpha;

    if (aSeed.w > 0.5) {
      // La corriente fluye hacia arriba y se abre a medida que sube.
      float u = fract(aSeed.x + uTime * 0.011 * (0.55 + phase));
      vec3 c = bezier(u);
      c.xy *= uHalf;
      float spread = mix(0.06, 0.72, u) * uHalf.y;
      pos = c + aOffset * spread;
      alpha = smoothstep(0.0, 0.12, u) * smoothstep(1.0, 0.82, u);
    } else {
      pos = vec3(position.xy * uHalf * 1.08, position.z);
      alpha = 0.5;
    }

    // Suspensión: cada grano flota en su propia fase.
    float t = uTime * 0.22;
    pos += vec3(
      sin(t * 1.3 + phase * 6.283),
      cos(t * 0.9 + phase * 12.1),
      sin(t * 0.7 + phase * 3.7)
    ) * 0.06 * (0.5 + aSeed.z);

    // Palmada de entrada: del origen a su lugar, escalonado por fase.
    float delay = phase * 0.4;
    float r = clamp((uReveal - delay) / 0.6, 0.0, 1.0);
    r = 1.0 - pow(1.0 - r, 3.0);
    pos = mix(uOrigin + aOffset * 0.12, pos, r);
    alpha *= smoothstep(0.0, 0.35, r);

    // El puntero aparta el polvo (en el plano de la pantalla).
    vec2 d = pos.xy - uPointer;
    float falloff = exp(-dot(d, d) / 0.45);
    pos.xy += (d / (length(d) + 0.0001)) * falloff * 0.5 * uPointerStrength;

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;

    // Profundidad de campo: lejos del plano focal, grano grande y tenue.
    float depth = -mv.z;
    float blur = clamp(abs(depth - ${CAMERA_Z.toFixed(1)}) / 2.6, 0.0, 1.0);
    vBlur = blur;
    vAlpha = alpha * (1.0 - blur * 0.82);
    vTint = fract(phase * 17.31);
    gl_PointSize = uSize * aSeed.z * (1.0 + blur * 1.8) * uPixelRatio * (${CAMERA_Z.toFixed(1)} / depth);
  }
`

const fragmentShader = /* glsl */ `
  uniform vec3 uColorCool;
  uniform vec3 uColorLight;
  uniform vec3 uColorGold;
  uniform float uIntensity;

  varying float vAlpha;
  varying float vBlur;
  varying float vTint;

  void main() {
    float d = length(gl_PointCoord - 0.5);
    float soft = mix(0.14, 0.5, vBlur);
    float a = smoothstep(0.5, 0.5 - soft, d) * vAlpha * uIntensity;
    if (a < 0.004) discard;
    vec3 color = mix(uColorCool, uColorLight, smoothstep(0.15, 0.85, vTint));
    // Uno de cada ~150 granos lleva oro: el acento, no el material.
    color = mix(color, uColorGold, step(0.993, vTint));
    gl_FragColor = vec4(color, a);
  }
`

function gaussian(random) {
  // Box–Muller, recortado para que no queden granos sueltos lejísimos.
  const u = Math.max(random(), 1e-6)
  const v = random()
  return Math.max(-2.6, Math.min(2.6, Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)))
}

function buildGeometry(count) {
  const random = Math.random
  const positions = new Float32Array(count * 3)
  const seeds = new Float32Array(count * 4)
  const offsets = new Float32Array(count * 3)
  const streamShare = 0.7

  for (let i = 0; i < count; i += 1) {
    const stream = i < count * streamShare
    positions[i * 3] = random() * 2 - 1
    positions[i * 3 + 1] = random() * 2 - 1
    positions[i * 3 + 2] = -3.2 + random() * 5

    seeds[i * 4] = random()
    seeds[i * 4 + 1] = random()
    seeds[i * 4 + 2] = 0.3 + Math.pow(random(), 3.2) * 1.5
    seeds[i * 4 + 3] = stream ? 1 : 0

    offsets[i * 3] = gaussian(random) * 0.55
    offsets[i * 3 + 1] = gaussian(random) * 0.55
    offsets[i * 3 + 2] = gaussian(random) * 1.1
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('aSeed', new BufferAttribute(seeds, 4))
  geometry.setAttribute('aOffset', new BufferAttribute(offsets, 3))
  return geometry
}

/**
 * @param {HTMLElement} container  nodo que recibe el canvas (cubre el cierre)
 * @param {{ colors: { cool: string, light: string, gold: string } }} options
 */
export function createChalkFieldScene(container, { colors }) {
  const narrowQuery = window.matchMedia('(max-width: 899px)')
  const coarse = window.matchMedia('(pointer: coarse)').matches
  const pixelRatio = Math.min(window.devicePixelRatio || 1, narrowQuery.matches ? 1.25 : 1.5)

  const renderer = new WebGLRenderer({ alpha: true, antialias: false, powerPreference: 'low-power' })
  renderer.setPixelRatio(pixelRatio)
  renderer.setClearColor(0x000000, 0)
  renderer.domElement.setAttribute('aria-hidden', 'true')
  container.appendChild(renderer.domElement)

  const scene = new Scene()
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 30)
  camera.position.z = CAMERA_Z

  const width0 = container.clientWidth || 1
  const height0 = container.clientHeight || 1
  const count = Math.round(Math.min(9000, Math.max(2200, (width0 * height0) / 115)))
  const geometry = buildGeometry(count)

  const uniforms = {
    uTime: { value: 0 },
    uReveal: { value: 0 },
    uPixelRatio: { value: pixelRatio },
    uSize: { value: narrowQuery.matches ? 3.6 : 4.4 },
    uHalf: { value: new Vector2(1, 1) },
    uP0: { value: new Vector3() },
    uP1: { value: new Vector3() },
    uP2: { value: new Vector3() },
    uP3: { value: new Vector3() },
    uOrigin: { value: new Vector3() },
    uPointer: { value: new Vector2(99, 99) },
    uPointerStrength: { value: 0 },
    uColorCool: { value: new Color(colors.cool) },
    uColorLight: { value: new Color(colors.light) },
    uColorGold: { value: new Color(colors.gold) },
    uIntensity: { value: narrowQuery.matches ? 0.62 : 0.78 },
  }

  const material = new ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  })

  const points = new Points(geometry, material)
  points.frustumCulled = false
  scene.add(points)

  let half = { x: 1, y: 1 }
  let frame = 0
  let playing = false
  let revealStart = null
  let clockStart = performance.now()
  let pausedAt = null
  const pointerTarget = { x: 0, y: 0, strength: 0 }
  const pointerNow = { x: 0, y: 0 }

  function layout() {
    const width = container.clientWidth || 1
    const height = container.clientHeight || 1
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    const halfHeight = CAMERA_Z * Math.tan((FOV * Math.PI) / 360)
    half = { x: halfHeight * camera.aspect, y: halfHeight }
    uniforms.uHalf.value.set(half.x, half.y)
    // La curva sigue la proporción del cierre, no el ancho de pantalla: en
    // tablet el cierre es apaisado y lleva la corriente de escritorio.
    const portrait = camera.aspect < 1.25
    const curve = portrait ? CURVE_NARROW : CURVE_WIDE
    ;['uP0', 'uP1', 'uP2', 'uP3'].forEach((key, index) => {
      uniforms[key].value.set(...curve[index])
    })
    // La palmada nace sobre la corriente, cerca de su primer tercio.
    const [x, y] = portrait ? [0.55, 0.7] : [0.42, -0.1]
    uniforms.uOrigin.value.set(x * half.x, y * half.y, 0)
    uniforms.uSize.value = narrowQuery.matches ? 3.6 : 4.4
    uniforms.uIntensity.value = narrowQuery.matches ? 0.62 : 0.78
  }

  function render() {
    renderer.render(scene, camera)
  }

  function tick(now) {
    frame = 0
    if (!playing) return
    uniforms.uTime.value = (now - clockStart) / 1000
    if (revealStart != null) {
      uniforms.uReveal.value = Math.min(1, (now - revealStart) / REVEAL_MS)
    }
    pointerNow.x += (pointerTarget.x - pointerNow.x) * 0.08
    pointerNow.y += (pointerTarget.y - pointerNow.y) * 0.08
    uniforms.uPointer.value.set(pointerNow.x, pointerNow.y)
    uniforms.uPointerStrength.value += (pointerTarget.strength - uniforms.uPointerStrength.value) * 0.06
    // Parallax leve del conjunto con el puntero.
    const tiltY = (pointerNow.x / half.x) * 0.06 * uniforms.uPointerStrength.value
    const tiltX = (-pointerNow.y / half.y) * 0.04 * uniforms.uPointerStrength.value
    points.rotation.y += (tiltY - points.rotation.y) * 0.1
    points.rotation.x += (tiltX - points.rotation.x) * 0.1
    render()
    frame = requestAnimationFrame(tick)
  }

  function onPointerMove(event) {
    if (coarse) return
    const rect = container.getBoundingClientRect()
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1
    const ny = -(((event.clientY - rect.top) / rect.height) * 2 - 1)
    pointerTarget.x = nx * half.x
    pointerTarget.y = ny * half.y
    pointerTarget.strength = 1
  }

  function onPointerLeave() {
    pointerTarget.strength = 0
  }

  const host = container.parentElement
  host?.addEventListener('pointermove', onPointerMove, { passive: true })
  host?.addEventListener('pointerleave', onPointerLeave)

  const resizeObserver = new ResizeObserver(() => {
    layout()
    if (!playing) render()
  })
  resizeObserver.observe(container)
  narrowQuery.addEventListener('change', layout)

  layout()
  render()

  return {
    play() {
      if (playing) return
      playing = true
      const now = performance.now()
      if (pausedAt != null) {
        clockStart += now - pausedAt
        if (revealStart != null) revealStart += now - pausedAt
      }
      pausedAt = null
      if (revealStart == null) revealStart = now
      frame = requestAnimationFrame(tick)
    },
    pause() {
      if (!playing) return
      playing = false
      pausedAt = performance.now()
      if (frame) cancelAnimationFrame(frame)
      frame = 0
    },
    dispose() {
      playing = false
      if (frame) cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      narrowQuery.removeEventListener('change', layout)
      host?.removeEventListener('pointermove', onPointerMove)
      host?.removeEventListener('pointerleave', onPointerLeave)
      geometry.dispose()
      material.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
    },
  }
}
