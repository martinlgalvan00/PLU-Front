import {
  ACESFilmicToneMapping,
  AmbientLight,
  CircleGeometry,
  CylinderGeometry,
  DirectionalLight,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  PointLight,
  Scene,
  SRGBColorSpace,
  TextureLoader,
  TorusGeometry,
  WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

/**
 * Medallón del sello. El logo queda en la cara, el canto es acero y la entrada
 * gira una sola vez hasta un reposo en tres cuartos. El puntero inclina y
 * vuelve. No hay loop.
 */

const ENTER_MS = 980
const REST_YAW = 0.42
const REST_PITCH = 0.12

function easeOut(progress) {
  return 1 - (1 - progress) ** 3
}

function loadLogo(src) {
  const loader = new TextureLoader()
  loader.setCrossOrigin('anonymous')
  return new Promise((resolve, reject) => {
    loader.load(src, resolve, undefined, reject)
  })
}

export function createEmblemScene(container, { src, animate }) {
  return loadLogo(src).then((texture) => {
    texture.colorSpace = SRGBColorSpace
    texture.anisotropy = 4

    const renderer = new WebGLRenderer({
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    })
    renderer.outputColorSpace = SRGBColorSpace
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.12
    renderer.setClearColor(0x000000, 0)
    const compact = (container.clientWidth || 0) < 280
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, compact ? 1.5 : 1.75))
    renderer.domElement.className = 'submission-landing__medallion-canvas'
    renderer.domElement.setAttribute('aria-hidden', 'true')
    container.replaceChildren(renderer.domElement)

    const scene = new Scene()
    const camera = new PerspectiveCamera(32, 1, 0.1, 20)
    camera.position.set(0, 0.03, 3.68)

    const pmrem = new PMREMGenerator(renderer)
    const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environment = environment

    scene.add(new AmbientLight(0xffffff, 0.28))
    const key = new DirectionalLight(0xffffff, 2.8)
    key.position.set(2.4, 3.1, 3.2)
    const fill = new DirectionalLight(0xd5e4f2, 0.45)
    fill.position.set(-2.8, 0.4, 2.4)
    const rimLight = new DirectionalLight(0xffffff, 1.4)
    rimLight.position.set(-1.2, 1.6, -2.4)
    const sweep = new PointLight(0xffffff, animate ? 8 : 0, 6)
    sweep.position.set(-1.6, 0.4, 1.8)
    scene.add(key, fill, rimLight, sweep)

    const rim = new MeshPhysicalMaterial({
      color: 0xb7c2cc,
      metalness: 1,
      roughness: 0.18,
      clearcoat: 0.55,
      clearcoatRoughness: 0.18,
    })
    const lip = new MeshPhysicalMaterial({
      color: 0xe7eef4,
      metalness: 1,
      roughness: 0.12,
      clearcoat: 0.7,
      clearcoatRoughness: 0.12,
    })
    const well = new MeshPhysicalMaterial({
      color: 0x24303c,
      metalness: 0.85,
      roughness: 0.32,
    })
    const back = new MeshPhysicalMaterial({
      color: 0x141c24,
      metalness: 0.75,
      roughness: 0.38,
    })
    const face = new MeshStandardMaterial({
      map: texture,
      metalness: 0.08,
      roughness: 0.42,
    })

    const coin = new Group()
    const body = new Mesh(new CylinderGeometry(1, 1, 0.2, 64), [rim, well, back])
    body.rotation.x = Math.PI / 2
    const edge = new Mesh(new TorusGeometry(0.962, 0.022, 12, 64), lip)
    edge.position.z = 0.104
    const print = new Mesh(new CircleGeometry(0.9, 64), face)
    print.position.z = 0.106
    coin.add(body, edge, print)
    scene.add(coin)

    let frame = null
    let tiltX = 0
    let tiltY = 0
    let tiltTargetX = 0
    let tiltTargetY = 0
    const started = performance.now()
    const fromYaw = animate ? 1.15 : REST_YAW
    const fromPitch = animate ? 0.42 : REST_PITCH

    function render(now = performance.now()) {
      const progress = animate ? Math.min(1, (now - started) / ENTER_MS) : 1
      const eased = easeOut(progress)
      coin.rotation.y = fromYaw + (REST_YAW - fromYaw) * eased + tiltX
      coin.rotation.x = fromPitch + (REST_PITCH - fromPitch) * eased + tiltY
      coin.scale.setScalar(animate ? 0.86 + 0.14 * eased : 1)
      sweep.position.x = -1.6 + eased * 3.2
      sweep.intensity = animate && progress < 1 ? 10 * Math.sin(progress * Math.PI) : 0
      renderer.render(scene, camera)
      return progress < 1
    }

    function step(now) {
      const entering = render(now)
      const nextX = tiltX + (tiltTargetX - tiltX) * 0.16
      const nextY = tiltY + (tiltTargetY - tiltY) * 0.16
      const tilting = Math.abs(nextX - tiltX) > 0.0004 || Math.abs(nextY - tiltY) > 0.0004
      tiltX = tilting ? nextX : tiltTargetX
      tiltY = tilting ? nextY : tiltTargetY
      frame = entering || tilting ? requestAnimationFrame(step) : null
      if (!frame) render(now)
    }

    function wake() {
      if (frame == null) frame = requestAnimationFrame(step)
    }

    function resize() {
      const width = container.clientWidth || 1
      const height = container.clientHeight || 1
      renderer.setSize(width, height, false)
      camera.aspect = width / Math.max(height, 1)
      camera.updateProjectionMatrix()
      renderer.render(scene, camera)
    }

    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(container)
    const visibility = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) wake()
      else if (frame != null) {
        cancelAnimationFrame(frame)
        frame = null
      }
    })
    visibility.observe(container)
    resize()
    wake()

    return {
      setTilt(x, y) {
        tiltTargetX = x
        tiltTargetY = y
        wake()
      },
      dispose() {
        if (frame != null) cancelAnimationFrame(frame)
        resizeObserver.disconnect()
        visibility.disconnect()
        body.geometry.dispose()
        edge.geometry.dispose()
        print.geometry.dispose()
        rim.dispose()
        lip.dispose()
        well.dispose()
        back.dispose()
        face.dispose()
        texture.dispose()
        environment.dispose()
        pmrem.dispose()
        renderer.dispose()
        renderer.forceContextLoss?.()
        renderer.domElement.remove()
      },
    }
  })
}
