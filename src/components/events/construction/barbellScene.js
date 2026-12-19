import {
  ACESFilmicToneMapping,
  AmbientLight,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

/**
 * Barra olímpica de la portada. Acero real, una entrada de los discos y después
 * reposo: no hay loop. `dispose()` suelta geometría, materiales y el contexto.
 */

const PLATE_RADIUS = { 20: 0.4, 15: 0.34, 10: 0.28, 5: 0.22 }
const PLATE_THICK = { 20: 0.072, 15: 0.06, 10: 0.05, 5: 0.04 }
const PLATE_GAP = 0.008
const COLLAR_X = 0.72
const SLIDE_MS = 640
const REST_YAW = 0.48
const REST_PITCH = 0.2

function steelMaterial(color, roughness) {
  return new MeshPhysicalMaterial({
    color,
    metalness: 1,
    roughness,
    clearcoat: 0.35,
    clearcoatRoughness: 0.4,
  })
}

function plateMaterial(color) {
  return new MeshPhysicalMaterial({
    color,
    metalness: 0.12,
    roughness: 0.34,
    clearcoat: 0.45,
    clearcoatRoughness: 0.28,
  })
}

function plateRimMaterial() {
  return new MeshPhysicalMaterial({
    color: 0xd5dde4,
    metalness: 1,
    roughness: 0.22,
    clearcoat: 0.4,
    clearcoatRoughness: 0.25,
  })
}

function seatPlates(weights) {
  let cursor = COLLAR_X + 0.04
  return weights.map((weight) => {
    const thick = PLATE_THICK[weight] ?? 0.03
    const x = cursor + thick / 2
    cursor += thick + PLATE_GAP
    return { weight, x, thick }
  })
}

export function createBarbellScene(container, { colors, animate = true } = {}) {
  const renderer = new WebGLRenderer({
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  })
  renderer.outputColorSpace = SRGBColorSpace
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.08
  renderer.setClearColor(0x000000, 0)
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
  renderer.domElement.className = 'construction-scene__canvas'
  renderer.domElement.setAttribute('aria-hidden', 'true')
  container.replaceChildren(renderer.domElement)

  const scene = new Scene()
  const camera = new PerspectiveCamera(30, 1, 0.1, 30)
  camera.position.set(0, 0.22, 2.55)
  camera.lookAt(0, 0, 0)

  const pmrem = new PMREMGenerator(renderer)
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  scene.environment = environment

  scene.add(new AmbientLight(0xffffff, 0.32))
  const key = new DirectionalLight(0xffffff, 2.8)
  key.position.set(2.8, 3.6, 3.6)
  const fill = new DirectionalLight(0xd5e4f2, 0.5)
  fill.position.set(-3.2, 0.8, 2.2)
  const rimLight = new DirectionalLight(0xffffff, 1.6)
  rimLight.position.set(-0.4, 1.8, -2.8)
  scene.add(key, fill, rimLight)

  const steel = new Color(colors?.steel || '#d5d8dc')
  const shaftMaterial = steelMaterial(steel, 0.46)
  const sleeveMaterial = steelMaterial(steel, 0.2)
  const collarMaterial = steelMaterial(new Color(colors?.collar || '#f4f6f8'), 0.16)

  const bar = new Group()
  scene.add(bar)

  const shaft = new Mesh(new CylinderGeometry(0.034, 0.034, 1.28, 48), shaftMaterial)
  shaft.rotation.z = Math.PI / 2
  bar.add(shaft)

  const geometries = [shaft.geometry]
  const rimMaterial = plateRimMaterial()
  const materials = [shaftMaterial, sleeveMaterial, collarMaterial, rimMaterial]

  function addSleeve(sign) {
    const sleeve = new Mesh(new CylinderGeometry(0.05, 0.05, 0.5, 48), sleeveMaterial)
    sleeve.rotation.z = Math.PI / 2
    sleeve.position.x = sign * 0.86
    const collar = new Mesh(new CylinderGeometry(0.062, 0.062, 0.028, 32), collarMaterial)
    collar.rotation.z = Math.PI / 2
    collar.position.x = sign * COLLAR_X
    bar.add(sleeve, collar)
    geometries.push(sleeve.geometry, collar.geometry)
  }
  addSleeve(1)
  addSleeve(-1)

  const plateMaterials = new Map()
  const plateGeometry = new Map()
  const movers = []
  let frame = null
  let tilt = 0
  let tiltTarget = 0

  function materialFor(weight) {
    const cached = plateMaterials.get(weight)
    if (cached) return cached
    const next = plateMaterial(new Color(colors?.plates?.[weight] || colors?.accent || '#7ec8ea'))
    plateMaterials.set(weight, next)
    materials.push(next)
    return next
  }

  function geometryFor(weight) {
    const cached = plateGeometry.get(weight)
    if (cached) return cached
    const radius = PLATE_RADIUS[weight] ?? 0.26
    const thick = PLATE_THICK[weight] ?? 0.03
    const next = new CylinderGeometry(radius, radius, thick, 48)
    plateGeometry.set(weight, next)
    geometries.push(next)
    return next
  }

  function clearPlates() {
    for (const mover of movers) bar.remove(mover.mesh)
    movers.length = 0
  }

  function setPlates(weights, { animate: shouldAnimate = animate } = {}) {
    clearPlates()
    const seated = seatPlates(weights)
    const now = performance.now()
    for (const seat of seated) {
      for (const sign of [1, -1]) {
        const mesh = new Mesh(geometryFor(seat.weight), [
          rimMaterial,
          materialFor(seat.weight),
          materialFor(seat.weight),
        ])
        mesh.rotation.z = Math.PI / 2
        const hub = new Mesh(
          new CylinderGeometry(0.075, 0.075, seat.thick + 0.004, 28),
          collarMaterial,
        )
        hub.rotation.z = Math.PI / 2
        geometries.push(hub.geometry)
        mesh.add(hub)
        const home = sign * seat.x
        const from = shouldAnimate ? home + sign * 0.55 : home
        mesh.position.x = from
        bar.add(mesh)
        movers.push({ mesh, from, home, start: now })
      }
    }
    wake()
  }

  function setTilt(radians) {
    tiltTarget = radians
    wake()
  }

  function resize() {
    const width = container.clientWidth || 1
    const height = container.clientHeight || 1
    renderer.setSize(width, height, false)
    camera.aspect = width / Math.max(height, 1)
    camera.position.z = width < 500 ? 4.15 : width < 760 ? 3.15 : 2.55
    camera.updateProjectionMatrix()
    render()
  }

  function render() {
    bar.rotation.x = REST_PITCH
    bar.rotation.y = REST_YAW + tilt * 0.35
    bar.rotation.z = tilt * 0.25
    renderer.render(scene, camera)
  }

  function step(now) {
    let moving = false
    for (const mover of movers) {
      const progress = Math.min(1, (now - mover.start) / SLIDE_MS)
      const eased = 1 - (1 - progress) ** 3
      mover.mesh.position.x = mover.from + (mover.home - mover.from) * eased
      if (progress < 1) moving = true
    }
    const nextTilt = tilt + (tiltTarget - tilt) * 0.14
    if (Math.abs(nextTilt - tilt) > 0.0004) {
      tilt = nextTilt
      moving = true
    } else {
      tilt = tiltTarget
    }
    render()
    frame = moving ? requestAnimationFrame(step) : null
  }

  function wake() {
    if (frame == null) frame = requestAnimationFrame(step)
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
    setPlates,
    setTilt,
    dispose() {
      if (frame != null) cancelAnimationFrame(frame)
      resizeObserver.disconnect()
      visibility.disconnect()
      for (const geometry of geometries) geometry.dispose()
      for (const material of materials) material.dispose()
      environment.dispose()
      pmrem.dispose()
      renderer.dispose()
      renderer.forceContextLoss?.()
      renderer.domElement.remove()
    },
  }
}
