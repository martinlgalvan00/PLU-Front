/**
 * Escena de render de la bandera argentina en seda, sobre el negro de la portada.
 *
 * No se publica con el sitio: la usa `render-national-flag.mjs` para generar
 * los cuadros quietos (y, si se pide, el video en loop) de la portada del
 * Campeonato Nacional. Tela, mástil, composición y shaders salen de
 * src/components/ui/nationalFlagCloth.js, el mismo módulo que usa la escena en
 * vivo: el cuadro quieto es, por construcción, su primer frame.
 *
 * Parámetros de URL: ?w=1600&h=1000&layout=landscape|portrait&ss=2
 * Expone `window.flagReady` (promesa) y `window.renderAt(segundos)`.
 */
import * as THREE from 'three'
import { createFlagRig, LOOP } from '../../src/components/ui/nationalFlagCloth.js'

const params = new URLSearchParams(location.search)
const WIDTH = Number(params.get('w') ?? 1600)
const HEIGHT = Number(params.get('h') ?? 1000)
const LAYOUT = params.get('layout') ?? 'landscape'
const SUPERSAMPLE = Number(params.get('ss') ?? 2)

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

async function setup() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(SUPERSAMPLE)
  renderer.setSize(WIDTH, HEIGHT)
  // --plu-obsidian (#05070a), el mismo negro del hero.
  renderer.setClearColor(0x05070a, 1)
  document.body.append(renderer.domElement)

  const rig = createFlagRig({ texture: await flagTexture(renderer), layout: LAYOUT, segments: [220, 140] })
  const { composition, uniforms, group } = rig
  const scene = new THREE.Scene()
  scene.add(group)
  const camera = new THREE.PerspectiveCamera(composition.fov, WIDTH / HEIGHT, 0.1, 50)
  camera.position.set(...composition.camera)
  camera.lookAt(...composition.target)

  window.renderAt = (seconds) => {
    uniforms.uTime.value = seconds % LOOP
    renderer.render(scene, camera)
    return true
  }
  window.renderAt(0)
}

window.flagLoop = LOOP
window.flagReady = setup()
