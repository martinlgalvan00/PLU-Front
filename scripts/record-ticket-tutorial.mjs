#!/usr/bin/env node
/**
 * Graba los videos de "Cómo usar tu entrada" (Mis entradas →
 * TicketHolderGuide): cómo funciona (la introducción), entrar con el QR, qué pasa en la puerta, la entrada de
 * entrenador, tandas y horarios, y sin señal o en papel. Pantallas reales con
 * la piel de marca, personas, códigos y cronograma ficticios (stories
 * `Demo/TutorialEntrada` y el puesto de `Demo/PuestoSeguridad` con su API
 * simulada). Nada sale a una base.
 *
 *   1. Levantar Storybook:  npx storybook dev -p 6036 --no-open
 *   2. Grabar:              node scripts/record-ticket-tutorial.mjs
 *
 * Sale a public/tutorials/entradas/<capítulo>.mp4 (9:16, 810×1440, H.264 sin
 * audio: lo reproduce cualquier teléfono) y <capítulo>.jpg (póster: la
 * portada del capítulo). Requiere ffmpeg y red para las fuentes de la marca.
 *
 * Opciones: --storybook=http://localhost:6036
 *           --only=como-funciona,entrar,puerta,entrenador,cronograma,sin-senal
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { focus, pause, step, tap, type } from './lib/tutorialRecorder.mjs'
import { brandFoot, chapterCover } from './lib/tutorialSkin.mjs'
import {
  GATE,
  WARMUP,
  buildCameras,
  parseArgs,
  recordChapter,
  station,
  writeVideo,
} from './lib/gateTutorial.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = path.join(ROOT, 'public', 'tutorials', 'entradas')
const { storybook, only } = parseArgs('http://localhost:6036')

const FOOT = brandFoot('Cómo usar tu entrada')
const WALLET = '.buyer-tickets-wallet__stage'

const doorDialog = (page) => page.getByRole('dialog')

async function closeDoor(page) {
  const close = doorDialog(page)
    .getByRole('button', { name: /cerrar/i })
    .first()
  if (await close.isVisible().catch(() => false)) await tap(page, close, { after: 300 })
  else await page.keyboard.press('Escape')
  await doorDialog(page)
    .waitFor({ state: 'detached', timeout: 5_000 })
    .catch(() => {})
  await pause(page, 350)
}

/** Una pestaña de la billetera, traída a la vista antes de tocarla. */
async function tapTab(page, name) {
  const tabTarget = page.locator('.buyer-tickets-wallet__switcher').getByText(name, { exact: true })
  await tabTarget.scrollIntoViewIfNeeded()
  await pause(page, 400)
  await tap(page, tabTarget, { after: 900 })
}

/** Portada de escena: el salto del teléfono de la persona al puesto. */
const sceneCover = (kicker, title, text) => chapterCover(kicker, title, text, FOOT)

const CHAPTERS = [
  {
    // La introducción: todo el recorrido en medio minuto, para quien nunca
    // entró con un QR. El detalle de cada parte queda en los capítulos que siguen.
    file: 'como-funciona',
    title: 'Cómo funciona',
    steps: 5,
    opening: chapterCover(
      'Antes de empezar',
      'Cómo funciona tu entrada',
      'Tu QR, la puerta y qué hacer si algo falla. En medio minuto.',
      FOOT,
    ),
    closing: `
      <span class="k">Para recordar</span>
      <h1 class="t">Tres cosas</h1>
      <ul class="list">
        <li><b>Tu QR</b>En Mis entradas y en el mail. Uno por persona.</li>
        <li><b>Respaldo</b>El código de puerta y el PDF, para cuando no se lee o no hay señal.</li>
        <li><b>Dudas</b>Mesa de acreditación, con tu DNI.</li>
      </ul>
      ${FOOT}`,
    closingHold: 4600,
    scenes: [
      {
        story: 'demo-tutorialentrada--entrada',
        ready: WALLET,
        async run(page) {
          const chapter = { steps: 5, context: 'Cómo funciona' }
          const qr = page.locator('.ticket-pass-preview__qr')
          await step(page, chapter, 1, 'Tu entrada es este QR. Está en Mis entradas y en el mail.', qr, { hold: 2200 })
          await step(
            page,
            chapter,
            2,
            'Uno por persona: cada nombre tiene el suyo.',
            page.locator('.buyer-tickets-wallet__switcher'),
            { hold: 500 },
          )
          await tap(page, page.getByRole('button', { name: 'Martín Ferraro', exact: true }), { after: 700 })
          await tap(page, page.getByRole('button', { name: 'Lucía Ferraro', exact: true }), { after: 400 })
          await step(
            page,
            chapter,
            3,
            '¿No se lee? Este código hace lo mismo.',
            page.locator('.ticket-pass-preview__gate'),
            { hold: 2200 },
          )
          await step(
            page,
            chapter,
            4,
            'Solo seguridad registra tu ingreso: si lo escaneás con tu cámara, no se gasta.',
            qr,
            { hold: 3000 },
          )
        },
      },
      {
        cover: sceneCover('En la puerta', 'Dos colores', 'Azul: te están cotejando. Verde: entraste.'),
        station: GATE,
        camera: 'spectator',
        async run(page) {
          const chapter = { steps: 5, context: 'Cómo funciona' }
          await step(page, chapter, 5, 'En la puerta, seguridad escanea tu QR.', station.scanner(page), { hold: 300 })
          await station.confirm(page).waitFor({ timeout: 25_000 })
          await step(page, chapter, 5, 'Azul: está cotejando tu nombre.', station.person(page), { hold: 2200 })
          await tap(page, station.confirm(page), { after: 700 })
          await station.outcome(page, 'checked_in')
          await step(page, chapter, 5, 'Verde: entraste.', station.verdict(page), { hold: 1800 })
        },
      },
    ],
  },
  {
    file: 'entrar',
    title: 'Entrar con tu QR',
    steps: 5,
    opening: chapterCover(
      'Tu entrada',
      'Entrar con tu QR',
      'Está en Mi cuenta → Mis entradas y en el mail de la compra.',
      FOOT,
    ),
    closing: chapterCover('En la puerta', 'DNI a mano', 'Seguridad puede pedírtelo junto con el QR.', FOOT),
    scenes: [
      {
        story: 'demo-tutorialentrada--entrada',
        ready: WALLET,
        async run(page) {
          const chapter = { steps: 5, context: 'Entrar con tu QR' }
          await step(
            page,
            chapter,
            1,
            'Cada persona tiene su QR: tocá su nombre.',
            page.locator('.buyer-tickets-wallet__switcher'),
            { hold: 600 },
          )
          await tap(page, page.getByRole('button', { name: 'Martín Ferraro', exact: true }), {
            after: 800,
          })
          await tap(page, page.getByRole('button', { name: 'Lucía Ferraro', exact: true }), {
            after: 500,
          })
          await step(
            page,
            chapter,
            2,
            'Este es el QR que se escanea en la puerta.',
            page.locator('.ticket-pass-preview__qr'),
            { hold: 1900 },
          )
          await step(
            page,
            chapter,
            3,
            '¿No se lee? Decile este código a seguridad.',
            page.locator('.ticket-pass-preview__gate'),
            { hold: 2100 },
          )
          const door = page.getByRole('button', { name: 'Mostrar en la puerta', exact: true })
          await step(page, chapter, 4, 'En la fila, tocá «Mostrar en la puerta».', door, { hold: 1200 })
          await focus(page, null)
          await tap(page, door, { after: 700 })
          await step(page, chapter, 5, 'Subí el brillo y acercá el teléfono al lector.', null, {
            hold: 2300,
          })
          await closeDoor(page)
        },
      },
    ],
  },
  {
    file: 'puerta',
    title: 'Qué pasa en la puerta',
    steps: 5,
    opening: chapterCover(
      'En la puerta',
      'Qué pasa en la puerta',
      'Qué mira seguridad, qué te puede pedir y adónde ir si no pasás.',
      FOOT,
    ),
    closing: `
      <span class="k">En la puerta</span>
      <h1 class="t">Tres cosas</h1>
      <ul class="list">
        <li><b>QR o código</b>Si el QR no se lee, dictá tu código de puerta.</li>
        <li><b>DNI</b>A mano: seguridad puede pedírtelo.</li>
        <li><b>Si no pasás</b>Mesa de acreditación, con tu DNI.</li>
      </ul>
      ${FOOT}`,
    closingHold: 4600,
    scenes: [
      {
        story: 'demo-tutorialentrada--entrada',
        ready: WALLET,
        async run(page) {
          const chapter = { steps: 5, context: 'Qué pasa en la puerta' }
          await step(page, chapter, 1, 'Mostrá tu QR con el brillo alto.', page.locator('.ticket-pass-preview__qr'), {
            hold: 2000,
          })
          await step(
            page,
            chapter,
            1,
            'Si no se lee, dictá tu código de puerta.',
            page.locator('.ticket-pass-preview__gate'),
            { hold: 2200 },
          )
        },
      },
      {
        cover: sceneCover('Del otro lado', 'Así te ve seguridad', 'La pantalla del puesto, en la puerta general.'),
        station: GATE,
        camera: 'spectator',
        async run(page) {
          const chapter = { steps: 5, context: 'Qué pasa en la puerta' }
          await step(page, chapter, 2, 'Seguridad escanea tu QR.', station.scanner(page), { hold: 400 })
          await station.confirm(page).waitFor({ timeout: 25_000 })
          await step(page, chapter, 2, 'Le aparece tu nombre y tu tipo de entrada.', station.person(page), {
            hold: 2400,
          })
          await step(
            page,
            chapter,
            3,
            'Las entradas no llevan foto: te puede pedir el DNI para cotejar el nombre.',
            station.name(page),
            { hold: 3200 },
          )
          await step(page, chapter, 4, 'Si coincide, confirma el ingreso.', station.confirm(page), { hold: 1300 })
          await tap(page, station.confirm(page), { after: 800 })
          await station.outcome(page, 'checked_in')
          await step(page, chapter, 4, 'Verde: pasás.', station.verdict(page), { hold: 2000 })
        },
      },
      {
        cover: sceneCover('En la puerta', 'Si no pasás', 'Seguridad te dice por qué.'),
        station: GATE,
        async run(page) {
          const chapter = { steps: 5, context: 'Qué pasa en la puerta' }
          await tap(page, station.codeTab(page), { after: 400 })
          await step(page, chapter, 5, 'Seguridad también puede escribir tu código.', station.codeInput(page), {
            hold: 1500,
          })
          await focus(page, null)
          await type(page, station.codeInput(page), 'H6N4KV')
          await tap(page, station.verify(page), { after: 800 })
          await station.outcome(page, 'already_used')
          await step(page, chapter, 5, 'Si esa entrada ya ingresó, la pantalla se pone roja.', station.verdict(page), {
            hold: 2800,
          })
          await focus(page, null)
          await type(page, station.codeInput(page), 'H3N6VB')
          await tap(page, station.verify(page), { after: 800 })
          await station.outcome(page, 'not_found')
          await step(page, chapter, 5, 'Si no es de este evento, tampoco pasa.', station.verdict(page), {
            hold: 2400,
          })
          await step(page, chapter, 5, 'En esos casos, andá a la mesa de acreditación con tu DNI.', station.verdict(page), {
            hold: 2800,
          })
        },
      },
    ],
  },
  {
    file: 'entrenador',
    title: 'Si sos entrenador',
    steps: 4,
    opening: chapterCover(
      'Entrada de entrenador',
      'Si sos entrenador',
      'Tu entrada trae dos QR: uno para la puerta general y otro para la entrada en calor.',
      FOOT,
    ),
    closing: chapterCover(
      'Si sos entrenador',
      'Un QR por puerta',
      'Espectador en la puerta general. Entrenador en la entrada en calor.',
      FOOT,
    ),
    scenes: [
      {
        story: 'demo-tutorialentrada--entrenador',
        ready: WALLET,
        async run(page) {
          const chapter = { steps: 4, context: 'Si sos entrenador' }
          await step(
            page,
            chapter,
            1,
            'Tu entrada trae dos QR: Entrenador y Espectador.',
            page.locator('.buyer-tickets-wallet__switcher'),
            { hold: 2400 },
          )
          await step(page, chapter, 1, 'Debajo dice qué abre cada uno.', page.getByText(/^Abre:/).first(), {
            hold: 2200,
          })
          await focus(page, null)
          await tapTab(page, 'Espectador')
          await step(page, chapter, 2, 'En la puerta general, mostrá el Espectador.', page.getByText(/^Abre:/).first(), {
            hold: 2600,
          })
          await focus(page, null)
          await tapTab(page, 'Entrenador')
        },
      },
      {
        cover: sceneCover('Entrada en calor', 'Con el QR Entrenador', 'Así lo ve seguridad en la entrada en calor.'),
        station: WARMUP,
        camera: 'coach',
        async run(page) {
          const chapter = { steps: 4, context: 'Si sos entrenador' }
          await step(page, chapter, 3, 'En la entrada en calor, escanean tu QR Entrenador.', station.scanner(page), {
            hold: 400,
          })
          await station.confirm(page).waitFor({ timeout: 25_000 })
          await step(page, chapter, 3, 'La ficha dice Entrada en calor: Sí.', station.warmup(page), { hold: 2600 })
          await step(page, chapter, 3, 'Seguridad confirma y pasás.', station.confirm(page), { hold: 1300 })
          await tap(page, station.confirm(page), { after: 800 })
          await station.outcome(page, 'checked_in')
          await pause(page, 1400)
        },
      },
      {
        cover: sceneCover('Entrada en calor', 'Con el QR Espectador', 'El de la puerta general no abre la entrada en calor.'),
        station: WARMUP,
        camera: 'coachGate',
        qrDelay: 1,
        async run(page) {
          const chapter = { steps: 4, context: 'Si sos entrenador' }
          await station.confirm(page).waitFor({ timeout: 25_000 })
          await step(page, chapter, 4, 'Con el Espectador, la línea dice No.', station.warmup(page), { hold: 2600 })
          await step(page, chapter, 4, 'Seguridad toca No pasa y te pide el Entrenador.', station.reject(page), {
            hold: 1600,
          })
          await tap(page, station.reject(page), { after: 700 })
          await step(page, chapter, 4, 'No se registró nada: mostrá el QR Entrenador.', station.verdict(page), {
            hold: 2600,
          })
        },
      },
    ],
  },
  {
    file: 'cronograma',
    title: 'Tandas y horarios',
    steps: 4,
    opening: chapterCover(
      'El día del torneo',
      'Tandas y horarios',
      'Cuando se publica, está en la página del torneo. Lo que sigue es un ejemplo.',
      FOOT,
    ),
    closing: chapterCover(
      'El día del torneo',
      'Llegá antes',
      'Los horarios se pueden correr: no esperes a la hora justa de la tanda.',
      FOOT,
    ),
    scenes: [
      {
        story: 'demo-tutorialentrada--cronograma',
        ready: '.public-schedule__panels',
        async run(page) {
          const chapter = { steps: 4, context: 'Tandas y horarios' }
          const days = page.locator('.public-schedule__days')
          await step(page, chapter, 1, 'Arriba, elegí el día.', days, { hold: 700 })
          await tap(page, page.getByRole('tab', { name: /Día 2/ }), { after: 1100 })
          await tap(page, page.getByRole('tab', { name: /Día 1/ }), { after: 500 })
          const focusTabs = page.locator('.public-schedule__focus')
          await step(page, chapter, 2, '¿Más de un tablado? Mirá uno solo.', focusTabs, { hold: 600 })
          await tap(page, page.getByRole('tab', { name: 'Tablado 1', exact: true }), { after: 1100 })
          await tap(page, page.getByRole('tab', { name: 'Todos', exact: true }), { after: 500 })
          const firstRow = page.locator('.public-schedule__table tbody tr').first()
          await step(page, chapter, 3, 'Cada tanda: hora, pesaje y cuántos compiten.', firstRow, {
            hold: 2300,
          })
          await step(
            page,
            chapter,
            4,
            'No lista nombres: buscá la categoría y el peso de quien venís a ver.',
            firstRow.locator('.public-schedule__session-profile'),
            { hold: 2800 },
          )
        },
      },
    ],
  },
  {
    file: 'sin-senal',
    title: 'Sin señal o en papel',
    steps: 3,
    opening: chapterCover(
      'Antes de salir',
      'Sin señal o en papel',
      'Tu entrada también es un PDF, con el mismo QR.',
      FOOT,
    ),
    closing: `
      <span class="k">Antes de salir</span>
      <h1 class="t">Tres cosas</h1>
      <ul class="list">
        <li><b>Sin señal</b>Abrí tu QR antes de llegar o llevalo en PDF.</li>
        <li><b>Brillo</b>Al máximo, sin tapar el código con el dedo.</li>
        <li><b>DNI</b>A mano: seguridad puede pedírtelo.</li>
      </ul>
      ${FOOT}`,
    closingHold: 4400,
    scenes: [
      {
        story: 'demo-tutorialentrada--sin-senal',
        ready: WALLET,
        async run(page) {
          const chapter = { steps: 3, context: 'Sin señal o en papel' }
          const pdf = page.getByRole('button', { name: 'Descargar PDF', exact: true })
          await step(
            page,
            chapter,
            1,
            '«Descargar PDF»: tu entrada con el QR, para usar sin señal o impresa.',
            pdf,
            { hold: 3000 },
          )
          const trigger = page.getByRole('button', { name: 'Cambiar día', exact: true })
          await step(page, chapter, 2, '¿Entrada de un día? Elegí el día acá.', page.locator('.ticket-day-change'), {
            hold: 900,
          })
          await focus(page, null)
          await tap(page, trigger, { after: 900 })
          await step(
            page,
            chapter,
            3,
            'Si no elegís, lo fija tu primer ingreso.',
            page.locator('.ticket-day-change__help'),
            { hold: 2600 },
          )
          const cancel = page.getByRole('button', { name: 'Cancelar', exact: true })
          if (await cancel.isVisible().catch(() => false)) await tap(page, cancel, { after: 400 })
        },
      },
    ],
  },
]

async function main() {
  mkdirSync(OUT_DIR, { recursive: true })
  const workDir = mkdtempSync(path.join(tmpdir(), 'ticket-tutorial-'))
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
