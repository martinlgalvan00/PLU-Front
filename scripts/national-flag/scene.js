/**
 * Escena de render de la bandera argentina en seda, sobre negro.
 *
 * No se publica con el sitio: la usa `render-national-flag.mjs` para generar,
 * cuadro por cuadro, el video en loop de la portada del Campeonato Nacional.
 * Todas las ondas son periódicas en `LOOP` segundos (frecuencias enteras), así
 * el último cuadro empalma con el primero sin salto.
 *
 * La escena en vivo (nationalFlagScene.js) suma brisa, onda corta y arranque
 * desde la calma: todo vale 0 en el primer frame, así que el cuadro quieto que
 * sale de acá sigue siendo idéntico a ese primer frame sin copiarlos.
 *
 * Parámetros de URL: ?w=1600&h=1000&layout=landscape|portrait&ss=2
 * Expone `window.flagReady` (promesa) y `window.renderAt(segundos)`.
 */
import * as THREE from 'three'

const params = new URLSearchParams(location.search)
const WIDTH = Number(params.get('w') ?? 1600)
const HEIGHT = Number(params.get('h') ?? 1000)
const LAYOUT = params.get('layout') ?? 'landscape'
const SUPERSAMPLE = Number(params.get('ss') ?? 2)
export const LOOP = 8

// Proporción del SVG oficial (800 × 500).
const FLAG_W = 1.6
const FLAG_H = 1.0

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uLoop;
  uniform vec2 uSize;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vDepth;

  const float TAU = 6.28318530718;

  // Desplazamiento de la tela. x: 0 en el asta, 1 en el extremo libre.
  vec3 cloth(vec2 uv) {
    float x = uv.x;
    float y = uv.y;
    float t = uTime / uLoop;
    float amp = 0.02 + 0.27 * pow(x, 1.05);
    float w = 0.60 * sin(TAU * (1.55 * x - 2.0 * t) + 0.9 * y)
            + 0.30 * sin(TAU * (3.1 * x + 0.45 * y - 3.0 * t) + 1.1)
            + 0.22 * sin(TAU * (0.7 * x - 1.1 * y - 1.0 * t) + 2.3)
            + 0.10 * sin(TAU * (5.2 * x - 0.6 * y - 5.0 * t) + 0.4);
    float z = amp * w;
    // Cae apenas hacia el extremo libre y se acorta al plegarse.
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
  uniform vec3 uBackground;
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vDepth;

  vec3 aces(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }

  void main() {
    vec3 base = pow(texture2D(uMap, vUv).rgb, vec3(2.2));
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
    vec3 graded = pow(aces(color * 1.15), vec3(1.0 / 2.2));
    // El asta se funde con el fondo (no con negro puro): sin borde recto a la vista.
    float hoist = smoothstep(0.0, 0.42, vUv.x);
    gl_FragColor = vec4(mix(uBackground, graded, hoist * hoist), 1.0);
  }
`

async function flagTexture(renderer) {
  const image = new Image()
  image.src = new URL('./flag-of-argentina.svg', import.meta.url).href
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = 3200
  canvas.height = 2000
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
  const texture = new THREE.CanvasTexture(canvas)
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy()
  texture.colorSpace = THREE.NoColorSpace
  return texture
}

const COMPOSITION = {
  // Escritorio: la bandera ocupa la derecha, entera y con el extremo libre en
  // cuadro; el texto vive a la izquierda.
  // Debe coincidir con COMPOSITION de src/components/ui/nationalFlagScene.js.
  landscape: {
    fov: 28,
    camera: [0, -0.25, 3.3],
    target: [0.2, 0.05, 0],
    flag: { position: [0.84, 0.02, 0], rotation: [0.14, -0.34, 0.07], scale: 0.84 },
    spot: [0.86, 0.05],
    spotRadius: 1.15,
  },
  // Teléfono: la bandera en el tercio de arriba, antes del 90% del ancho (el
  // escenario 9:16 se recorta a los costados); el texto queda abajo, sobre negro.
  portrait: {
    fov: 30,
    camera: [0, 0, 3.6],
    target: [0, 0.35, 0],
    flag: { position: [-0.05, 1.0, 0], rotation: [0.15, -0.36, 0.1], scale: 0.52 },
    spot: [-0.02, 1.0],
    spotRadius: 0.9,
  },
}

async function setup() {
  const layout = COMPOSITION[LAYOUT] ?? COMPOSITION.landscape
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(SUPERSAMPLE)
  renderer.setSize(WIDTH, HEIGHT)
  renderer.setClearColor(0x05070a, 1)
  document.body.append(renderer.domElement)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(layout.fov, WIDTH / HEIGHT, 0.1, 50)
  camera.position.set(...layout.camera)
  camera.lookAt(...layout.target)

  const uniforms = {
    uTime: { value: 0 },
    uLoop: { value: LOOP },
    uSize: { value: new THREE.Vector2(FLAG_W, FLAG_H) },
    uMap: { value: await flagTexture(renderer) },
    uKey: { value: new THREE.Vector3(-1.0, 0.4, 0.3) },
    uFill: { value: new THREE.Vector3(0.8, -0.3, 0.6) },
    uSpot: { value: new THREE.Vector2(...layout.spot) },
    uSpotRadius: { value: layout.spotRadius },
    // --plu-obsidian (#05070a), el mismo negro del hero.
    uBackground: { value: new THREE.Vector3(5 / 255, 7 / 255, 10 / 255) },
  }
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    side: THREE.DoubleSide,
  })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 220, 140), material)
  mesh.position.set(...layout.flag.position)
  mesh.rotation.set(...layout.flag.rotation)
  mesh.scale.setScalar(layout.flag.scale)
  scene.add(mesh)

  window.renderAt = (seconds) => {
    uniforms.uTime.value = seconds % LOOP
    renderer.render(scene, camera)
    return true
  }
  window.renderAt(0)
}

window.flagLoop = LOOP
window.flagReady = setup()
