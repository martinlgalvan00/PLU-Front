#!/usr/bin/env node
/**
 * Graba los videos de "Cómo entrar a competir" (Credencial → AthleteGateGuide):
 * mostrar el QR, qué ve seguridad, el código para dictar, la entrada en calor,
 * sin señal y si no te dejan pasar. La credencial sale de las stories
 * `Demo/TutorialAtleta`; el puesto, de `Demo/PuestoSeguridad` con su API
 * simulada (scripts/lib/gateTutorial.mjs). Persona y códigos ficticios.
 *
 *   1. Levantar Storybook:  npx storybook dev -p 6036 --no-open
 *   2. Grabar:              node scripts/record-athlete-tutorial.mjs
 *
 * Sale a public/tutorials/atleta/<capítulo>.mp4 (9:16, 810×1440, H.264 sin
 * audio) y <capítulo>.jpg (póster). Requiere ffmpeg y red para las fuentes.
 *
 * Opciones: --storybook=http://localhost:6036
 *           --only=como-funciona,mostrar,seguridad,codigo,calor,sin-senal,no-pasa
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { focus, pause, step, tap, type } from './lib/tutorialRecorder.mjs'
import { brandFoot, chapterCover } from './lib/tutorialSkin.mjs'
import {
  ATHLETE_DOOR_CODE,
  GATE,
  WARMUP,
  buildCameras,
  parseArgs,
  recordChapter,
  station,
  writeVideo,
} from './lib/gateTutorial.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = path.join(ROOT, 'public', 'tutorials', 'atleta')
const { storybook, only } = parseArgs('http://localhost:6036')

const FOOT = brandFoot('Cómo entrar a competir')
const cover = (kicker, title, text) => chapterCover(kicker, title, text, FOOT)
const CREDENTIAL = { story: 'demo-tutorialatleta--credencial', ready: '.account-qr__door' }

const doorButton = (page) => page.locator('.account-qr__door')
const doorPass = (page) => page.getByRole('dialog')

async function openDoor(page) {
  await tap(page, doorButton(page), { after: 900 })
  await doorPass(page).locator('.door-pass__qr').waitFor({ timeout: 10_000 })
  await pause(page, 600)
}

/** Centra un elemento del modo puerta: la banda de abajo no lo tiene que tapar. */
async function reveal(page, locator) {
  await locator.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }))
  await pause(page, 700)
  return locator
}

/** Así te ve seguridad: el puesto escanea tu QR y confirma. */
function scannedAtGate(chapter, from) {
  return {
    cover: cover('Del otro lado', 'Así te ve seguridad', 'La pantalla del puesto, en la puerta general.'),
    station: GATE,
    camera: 'athlete',
    async run(page) {
      await step(page, chapter, from, 'Seguridad escanea tu QR.', station.scanner(page), { hold: 400 })
      await station.confirm(page).waitFor({ timeout: 25_000 })
      await step(page, chapter, from + 1, 'Le aparece tu ficha: foto, nombre y categoría.', station.person(page), {
        hold: 2600,
      })
      await step(page, chapter, from + 2, 'Mira tu cara: tiene que ser la de la foto de tu perfil.', station.person(page), {
        hold: 3000,
      })
      await step(page, chapter, from + 3, 'Si coincide, confirma el ingreso.', station.confirm(page), { hold: 1300 })
      await tap(page, station.confirm(page), { after: 800 })
      await station.outcome(page, 'checked_in')
      await step(page, chapter, from + 3, 'Verde: pasás.', station.verdict(page), { hold: 2000 })
    },
  }
}

const CHAPTERS = [
  {
    // La introducción: todo el recorrido en medio minuto. El detalle de cada
    // parte queda en los capítulos que siguen.
    file: 'como-funciona',
    title: 'Cómo funciona',
    steps: 5,
    opening: cover('Antes de empezar', 'Cómo entrar a competir', 'Tu credencial, las dos puertas y qué hacer si algo falla.'),
    closing: `
      <span class="k">Para recordar</span>
      <h1 class="t">Tres cosas</h1>
      <ul class="list">
        <li><b>Tu foto</b>Al día en tu perfil: seguridad coteja tu cara.</li>
        <li><b>Dos puertas</b>La general y, el día que competís, la entrada en calor.</li>
        <li><b>Dudas</b>Mesa de acreditación, con tu DNI.</li>
      </ul>
      ${FOOT}`,
    closingHold: 4600,
    scenes: [
      {
        ...CREDENTIAL,
        async run(page) {
          const chapter = { steps: 5, context: 'Cómo funciona' }
          await step(page, chapter, 1, 'Tu credencial: un solo QR para todos tus torneos.', doorButton(page), { hold: 1600 })
          await focus(page, null)
          await openDoor(page)
          await step(
            page,
            chapter,
            2,
            'Es personal: lleva tu nombre y tu competencia.',
            await reveal(page, doorPass(page).locator('.door-pass__identity')),
            { hold: 2200 },
          )
          await step(
            page,
            chapter,
            3,
            '¿No se lee? Dictá tu código de puerta.',
            await reveal(page, doorPass(page).locator('.door-pass__spoken')),
            { hold: 2200 },
          )
          await step(
            page,
            chapter,
            4,
            'Solo seguridad registra tu ingreso: si lo escaneás con tu cámara, no se gasta.',
            await reveal(page, doorPass(page).locator('.door-pass__qr-frame')),
            { hold: 3000 },
          )
        },
      },
      {
        cover: cover('En la puerta', 'Dos colores', 'Azul: te están cotejando. Verde: pasaste.'),
        station: GATE,
        camera: 'athlete',
        async run(page) {
          const chapter = { steps: 5, context: 'Cómo funciona' }
          await step(page, chapter, 5, 'Seguridad escanea tu QR.', station.scanner(page), { hold: 300 })
          await station.confirm(page).waitFor({ timeout: 25_000 })
          await step(page, chapter, 5, 'Azul: coteja tu cara con tu foto.', station.person(page), { hold: 2400 })
          await tap(page, station.confirm(page), { after: 700 })
          await station.outcome(page, 'checked_in')
          await step(page, chapter, 5, 'Verde: pasaste.', station.verdict(page), { hold: 1800 })
        },
      },
    ],
  },
  {
    file: 'mostrar',
    title: 'Tu QR en la puerta',
    steps: 4,
    opening: cover('Tu credencial', 'Tu QR en la puerta', 'Un solo QR para tus torneos, en vivo desde tu cuenta.'),
    closing: cover('En la puerta', 'Brillo al máximo', 'Y el teléfono cerca del lector.'),
    scenes: [
      {
        ...CREDENTIAL,
        async run(page) {
          const chapter = { steps: 4, context: 'Tu QR en la puerta' }
          await step(page, chapter, 1, 'En Credencial, tocá «Mostrar en la puerta».', doorButton(page), { hold: 1600 })
          await focus(page, null)
          await openDoor(page)
          await step(page, chapter, 1, 'Tu QR queda grande y solo.', doorPass(page).locator('.door-pass__qr-frame'), {
            hold: 2000,
          })
          await step(
            page,
            chapter,
            2,
            'Dice «En vivo» con la hora corriendo: así seguridad sabe que no es una captura.',
            await reveal(page, doorPass(page).locator('.door-pass__live')),
            { hold: 3400 },
          )
          await step(page, chapter, 3, 'Arriba, tu competencia: división, categoría, peso y tanda.', await reveal(page, doorPass(page).locator('.door-pass__identity')), {
            hold: 3000,
          })
          await step(page, chapter, 4, 'Subí el brillo y acercá el teléfono al lector.', null, { hold: 2400 })
        },
      },
    ],
  },
  {
    file: 'seguridad',
    title: 'Qué ve seguridad',
    steps: 4,
    opening: cover('En la puerta', 'Qué ve seguridad', 'Tu ficha con foto: cotejan tu cara antes de dejarte pasar.'),
    closing: cover('Antes del torneo', 'Tu foto al día', 'Seguridad coteja tu cara con la foto de tu perfil.'),
    scenes: [
      {
        ...CREDENTIAL,
        async run(page) {
          const chapter = { steps: 4, context: 'Qué ve seguridad' }
          await focus(page, null)
          await openDoor(page)
          await step(page, chapter, 1, 'Mostrás tu QR en la puerta.', doorPass(page).locator('.door-pass__qr-frame'), {
            hold: 2000,
          })
        },
      },
      scannedAtGate({ steps: 4, context: 'Qué ve seguridad' }, 1),
    ],
  },
  {
    file: 'codigo',
    title: 'Si el QR no se lee',
    steps: 4,
    opening: cover('En la puerta', 'Si el QR no se lee', 'Dictá tu código de puerta: 6 letras y números.'),
    closing: cover('Si el QR no se lee', 'Dictá tu código', 'Lo tenés debajo de tu QR. Sin QR ni código: mesa de acreditación.'),
    scenes: [
      {
        ...CREDENTIAL,
        async run(page) {
          const chapter = { steps: 4, context: 'Si el QR no se lee' }
          await focus(page, null)
          await openDoor(page)
          await step(page, chapter, 1, 'Debajo del QR está tu código de puerta.', await reveal(page, doorPass(page).locator('.door-pass__spoken')), {
            hold: 2800,
          })
          await step(page, chapter, 2, 'Si el lector no toma el QR, dictáselo a seguridad.', await reveal(page, doorPass(page).locator('.door-pass__spoken')), {
            hold: 2400,
          })
        },
      },
      {
        cover: cover('Del otro lado', 'Seguridad lo escribe', 'Y le aparece la misma ficha que con el QR.'),
        station: GATE,
        async run(page) {
          const chapter = { steps: 4, context: 'Si el QR no se lee' }
          await tap(page, station.codeTab(page), { after: 400 })
          await step(page, chapter, 2, 'Seguridad toca Código y escribe el tuyo.', station.codeInput(page), { hold: 1500 })
          await focus(page, null)
          await type(page, station.codeInput(page), ATHLETE_DOOR_CODE)
          await tap(page, station.verify(page), { after: 800 })
          await station.confirm(page).waitFor({ timeout: 15_000 })
          await step(page, chapter, 3, 'Aparece tu ficha, con tu foto.', station.person(page), { hold: 2400 })
          await step(page, chapter, 3, 'Si coincide, confirma el ingreso.', station.confirm(page), { hold: 1200 })
          await tap(page, station.confirm(page), { after: 800 })
          await station.outcome(page, 'checked_in')
          await step(page, chapter, 3, 'Verde: pasás.', station.verdict(page), { hold: 1600 })
          await step(page, chapter, 4, 'El DNI y el número de socio no abren el puesto.', null, { hold: 2600 })
          await step(page, chapter, 4, 'Sin QR ni código, andá a la mesa de acreditación.', null, { hold: 2600 })
        },
      },
    ],
  },
  {
    file: 'calor',
    title: 'Entrada en calor',
    steps: 4,
    opening: cover('El día que competís', 'Entrada en calor', 'Tiene su propio control de seguridad.'),
    closing: cover('Entrada en calor', 'El día que competís', 'Tu entrenador entra con el QR Entrenador de su entrada.'),
    scenes: [
      {
        station: WARMUP,
        camera: 'athlete',
        async run(page) {
          const chapter = { steps: 4, context: 'Entrada en calor' }
          await step(page, chapter, 1, 'La entrada en calor tiene su propio puesto.', page.locator('.checkin-app__top'), {
            hold: 2200,
          })
          await focus(page, null)
          await station.confirm(page).waitFor({ timeout: 25_000 })
          await step(page, chapter, 2, 'El día que competís, tu ficha dice Entrada en calor: Sí.', station.warmup(page), {
            hold: 3000,
          })
          await step(page, chapter, 2, 'Seguridad confirma y pasás.', station.confirm(page), { hold: 1200 })
          await tap(page, station.confirm(page), { after: 800 })
          await station.outcome(page, 'checked_in')
          await pause(page, 1400)
        },
      },
      {
        cover: cover('Entrada en calor', 'Otro día', 'Si ese día no competís, la entrada en calor no te abre.'),
        station: WARMUP,
        camera: 'athlete',
        athleteOtherDay: true,
        qrDelay: 1,
        async run(page) {
          const chapter = { steps: 4, context: 'Entrada en calor' }
          await station.confirm(page).waitFor({ timeout: 25_000 })
          await step(page, chapter, 3, 'Si ese día no competís, la línea dice No.', station.warmup(page), { hold: 2800 })
          await step(page, chapter, 3, 'No pasás a la entrada en calor. La puerta general sigue abierta.', station.warmup(page), {
            hold: 3200,
          })
          await step(page, chapter, 4, 'Tu entrenador entra con el QR Entrenador de su entrada.', null, { hold: 2800 })
        },
      },
    ],
  },
  {
    file: 'sin-senal',
    title: 'Sin señal',
    steps: 4,
    opening: cover('Antes de salir', 'Sin señal', 'Tu QR guardado en el teléfono, en PDF o en imagen.'),
    closing: `
      <span class="k">Antes de salir</span>
      <h1 class="t">Tres cosas</h1>
      <ul class="list">
        <li><b>Con señal</b>Abrí tu credencial antes de salir: queda guardada.</li>
        <li><b>Respaldo</b>PDF o imagen, impresa o en la galería.</li>
        <li><b>DNI</b>A mano, por cualquier cosa.</li>
      </ul>
      ${FOOT}`,
    closingHold: 4600,
    scenes: [
      {
        ...CREDENTIAL,
        async run(page) {
          const chapter = { steps: 4, context: 'Sin señal' }
          await step(page, chapter, 1, 'Antes de salir, abrí tu credencial con señal.', doorButton(page), { hold: 2400 })
          await step(page, chapter, 2, 'El teléfono guarda una copia del QR y del código por 14 días.', doorButton(page), {
            hold: 3200,
          })
          await step(page, chapter, 3, 'También podés bajarla en PDF o en imagen.', page.locator('.account-qr__downloads'), {
            hold: 2800,
          })
          await step(
            page,
            chapter,
            4,
            'Con señal, mostrá el QR en vivo: con una captura te pueden pedir que abras tu cuenta.',
            doorButton(page),
            { hold: 3400 },
          )
        },
      },
    ],
  },
  {
    file: 'no-pasa',
    title: 'Si no te dejan pasar',
    steps: 4,
    opening: cover('Antes del torneo', 'Si no te dejan pasar', 'Qué revisar antes de ir y adónde ir si algo falla.'),
    closing: cover('Si algo falla', 'Mesa de acreditación', 'Con tu DNI: ahí lo resuelven.'),
    scenes: [
      {
        story: 'demo-tutorialatleta--accesos',
        ready: '.account-qr__door',
        async run(page) {
          const chapter = { steps: 4, context: 'Si no te dejan pasar' }
          await step(page, chapter, 1, 'En «Tus accesos», cada torneo dice si podés entrar.', page.getByText('Tus accesos', { exact: true }), {
            hold: 2600,
          })
          await step(page, chapter, 1, 'Habilitado: tu QR abre la puerta.', page.getByText('Habilitado para ingresar').last(), {
            hold: 2200,
          })
          await step(page, chapter, 2, 'Pago pendiente: completalo antes del torneo.', page.getByText('Pago pendiente').last(), {
            hold: 2800,
          })
          await step(page, chapter, 3, 'Tu QR abre la puerta solo en las fechas del torneo.', null, { hold: 2600 })
        },
      },
      {
        cover: cover('En la puerta', 'Si algo no coincide', 'El puesto no te deja pasar.'),
        station: GATE,
        async run(page) {
          const chapter = { steps: 4, context: 'Si no te dejan pasar' }
          await tap(page, station.codeTab(page), { after: 400 })
          await type(page, station.codeInput(page), 'H3N6VB')
          await tap(page, station.verify(page), { after: 800 })
          await station.outcome(page, 'not_found')
          await step(page, chapter, 4, 'Si el puesto no encuentra tu credencial, no pasás.', station.verdict(page), {
            hold: 2600,
          })
          await step(page, chapter, 4, 'Andá a la mesa de acreditación con tu DNI.', station.verdict(page), { hold: 2600 })
        },
      },
    ],
  },
]

async function main() {
  mkdirSync(OUT_DIR, { recursive: true })
  const workDir = mkdtempSync(path.join(tmpdir(), 'athlete-tutorial-'))
  try {
    const cameras = await buildCameras(workDir)
    for (const chapter of CHAPTERS) {
      if (only && !only.has(chapter.file)) continue
      const capture = await recordChapter(chapter, { cameras, storybook })
      writeVideo(capture, OUT_DIR, chapter.file)
    }
  } finally {
    try {
      rmSync(workDir, { recursive: true, force: true })
    } catch {
      console.warn(`No se pudo borrar ${workDir}`)
    }
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
