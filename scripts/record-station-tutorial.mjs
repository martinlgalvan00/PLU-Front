#!/usr/bin/env node
/**
 * Graba el tutorial del puesto de Seguridad (botón Tutorial de
 * SecurityStationPage) sobre la pantalla real, con personas ficticias.
 *
 *   1. Levantar Storybook:  npx storybook dev -p 6007 --no-open
 *   2. Grabar:              node scripts/record-station-tutorial.mjs
 *
 * Sale a public/tutorials/seguridad/:
 * - <capítulo>.webm + .mp4 (H.264, para iPhone) + <capítulo>.jpg (póster): athlete, coach, spectator
 *   (uno por tipo de QR) y scan, manual, reject, offline (uno por acción).
 * - credencial-atleta.webp, credencial-entrenador.webp y
 *   credencial-espectador.webp: lo que muestra la gente en la fila (sección
 *   "Cómo se ven las credenciales").
 * Requiere ffmpeg en el PATH (cámara falsa con un QR y el póster).
 *
 * Nada sale a una base: la story `Demo/PuestoSeguridad` monta el puesto sin
 * API y este script simula con `page.route` lo que el puesto pide (estado,
 * lista sin señal, escaneo con preview/commit y sincronización), con la misma
 * forma y las mismas reglas que `POST /api/tickets/checkin/station`.
 *
 * Un capítulo puede pasar por dos puestos (puerta general y entrada en calor):
 * cada parte se graba en su propio navegador, con su cámara, y los cuadros se
 * unen en un solo video. La portada de la parte siguiente tapa el cambio.
 *
 * Portadas: el título, el resumen y la ficha "Qué abre / Qué mirar" salen de
 * los textos de la guía (securityGate.station.guide en es.js); la ficha de
 * cada tipo de QR muestra la credencial capturada (credencial-*.webp), así que
 * las credenciales se capturan primero. La banda dice siempre qué QR y qué
 * puerta se están mirando.
 *
 * Opciones: --only=athlete,coach,credentials  --storybook=http://localhost:6007
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import QRCode from 'qrcode'
import { DOOR_PRIVACY_VERSION, doorPrivacySalt, hashDoorToken } from '../shared/doorPrivacy.js'
import es from '../src/i18n/locales/es.js'
import {
  OVERLAY,
  SCALE,
  encode,
  focus,
  joinCaptures,
  pause,
  startScreencast,
  step,
  tap,
  type,
} from './lib/tutorialRecorder.mjs'
import { PLU_EMBLEM, STATION_SKIN, brandFoot, cover, loadBrandFonts } from './lib/tutorialSkin.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = path.join(ROOT, 'public', 'tutorials', 'seguridad')
const SIZE = { width: 390, height: 760 }
const EVENT_SLUG = 'pitbull-classic-2026'

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value = 'true'] = arg.replace(/^--/, '').split('=')
    return [key, value]
  }),
)
const STORYBOOK = args.storybook ?? 'http://localhost:6007'
const ONLY = args.only ? new Set(args.only.split(',')) : null

/* ── Puestos: la story de cada zona (el encabezado dice dónde se está) ───── */
const GATE = 'gate_tickets'
const WARMUP = 'athletes_coaches'
const STATION_STORY = {
  [GATE]: 'demo-puestoseguridad--puesto-puerta-general',
  [WARMUP]: 'demo-puestoseguridad--puesto',
}
// Los nombres que el puesto muestra en su encabezado.
const ZONE_NAME = { [GATE]: 'Puerta general', [WARMUP]: 'Entrada en calor' }

/* ── Textos de la guía (los mismos que lee el guardia debajo del video) ── */
const GUIDE = es.securityGate.station.guide
/** Las primeras `n` oraciones de un texto de la guía, tal cual. */
const sentences = (text, n) => (text.match(/[^.]+\./g) ?? [text]).slice(0, n).join('').trim()
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const copy = (id) => ({ title: GUIDE.chapters[id].title, summary: GUIDE.chapters[id].summary })
const CREDENTIAL = GUIDE.credentials
const FOOT = brandFoot('Tutorial del puesto', PLU_EMBLEM)
const credentialShot = (file) => {
  const webp = path.join(OUT_DIR, `${file}.webp`)
  return existsSync(webp) ? `data:image/webp;base64,${readFileSync(webp).toString('base64')}` : null
}

/* ── Portadas ────────────────────────────────────────────────────────────
 * Capítulo: rótulo con el número y el grupo, título y, para cada tipo de QR,
 * la credencial que te van a mostrar con qué abre y qué mirar. */
function chapterCover(chapter, index) {
  const kicker = `${index} de ${CHAPTER_COUNT} · ${chapter.group}`
  const head = `<span class="k">${esc(kicker)}</span><h1 class="t">${esc(chapter.title)}</h1><span class="r"></span>`
  if (!chapter.credential) return `${head}<p class="s">${esc(chapter.summary)}</p>${FOOT}`
  const { file, opens, checks } = chapter.credential
  const shot = credentialShot(file)
  return `${head}
    <div class="spec">
      ${shot ? `<img src="${shot}" alt="">` : '<span></span>'}
      <dl>
        <div><dt>${esc(GUIDE.opensLabel)}</dt><dd>${esc(opens)}</dd></div>
        <div><dt>${esc(GUIDE.checksLabel)}</dt><dd>${esc(checks)}</dd></div>
      </dl>
    </div>${FOOT}`
}

/** Cambio de puesto dentro de un capítulo: de qué puerta a cuál se pasa. */
function zoneCover(chapter, from, part) {
  return `<span class="k">${esc(chapter.title)}</span>
    <div class="route"><span>${esc(ZONE_NAME[from])}</span><i>→</i><b>${esc(ZONE_NAME[part.zoneScope])}</b></div>
    <h1 class="t">${esc(part.cover.title)}</h1><span class="r"></span>
    <p class="s">${esc(part.cover.text)}</p>${FOOT}`
}

const ruleCover = (chapter) =>
  `<span class="k">Para recordar · ${esc(chapter.title)}</span>
   <h1 class="t is-rule">${esc(chapter.rule)}</h1><span class="r"></span>${FOOT}`

/* ── Ritmo ───────────────────────────────────────────────────────────────
 * Las portadas con ficha se leen más: título, qué abre y qué mirar. */
const HOLD = { cover: 3000, credentialCover: 5200, zoneOut: 1700, zoneIn: 2200, rule: 3400 }

/* ── Personas ficticias ──────────────────────────────────────────────────
 * Cada QR es una credencial. La entrada de entrenador emite dos (Espectador
 * para la puerta general y ENTRENADOR para la entrada en calor, ver
 * coachTicketCredentials); `scopes` es su `credential_scopes`, que el servidor
 * no manda al puesto. */
const TOKENS = {
  athlete: 'd4444444-4444-4444-8444-444444444444',
  coachGate: 'c5555555-5555-4555-8555-555555555555',
  coach: 'c6666666-6666-4666-8666-666666666666',
  spectator: 'e7777777-7777-4777-8777-777777777777',
}
const PORTRAIT_TOKEN = 'demo-portrait'
const PEOPLE = {
  athlete: {
    kind: 'athlete',
    name: 'Martina Rivas',
    credential: null,
    detail: 'Raw · Open',
    warmup: { allowed: true, reason: 'competes' },
    portrait: PORTRAIT_TOKEN,
  },
  coachGate: {
    kind: 'ticket',
    name: 'Tomás Gómez',
    credential: 'Espectador',
    detail: 'ENTRENADOR 1 DÍA',
    warmup: { allowed: false, reason: 'not_included' },
    portrait: null,
    scopes: [GATE],
  },
  coach: {
    kind: 'ticket',
    name: 'Tomás Gómez',
    credential: 'ENTRENADOR',
    detail: 'ENTRENADOR 1 DÍA',
    warmup: { allowed: true, reason: 'credential' },
    portrait: null,
    scopes: [WARMUP],
  },
  spectator: {
    kind: 'ticket',
    name: 'Lucía Ferraro',
    credential: 'Entrada general',
    detail: 'PÚBLICO GENERAL 1 DÍA',
    warmup: { allowed: false, reason: 'not_included' },
    portrait: null,
    scopes: [GATE],
  },
}
// Códigos dictados ficticios, sin I, L, O, 0 ni 1. H3N6VB no es de nadie.
const CODES = { K4M7QP: 'coach', R8T2WX: 'spectator' }

function personFor(code) {
  const raw = String(code ?? '')
  const byToken = Object.keys(TOKENS).find((who) => raw.includes(TOKENS[who]))
  if (byToken) return byToken
  return CODES[raw.toUpperCase().replace(/[^A-Z0-9]/g, '')] ?? null
}

// Una silueta, no una foto: el video muestra dónde va la cara sin usar la de nadie.
const PORTRAIT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
  <rect width="96" height="96" fill="#d5dde5"/>
  <circle cx="48" cy="38" r="17" fill="#6d7c8a"/>
  <path d="M13 96c2-20 16-31 35-31s33 11 35 31z" fill="#6d7c8a"/>
</svg>`

const json = (route, body, status = 200, headers = {}) =>
  route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) })

/**
 * El veredicto del servidor para el puesto de `zoneScope`:
 * - preview: identifica sin registrar (la zona de una entrada se decide al confirmar).
 * - deny: "No pasa" queda en la auditoría; no devuelve a la persona.
 * - commit: una entrada sólo abre las zonas de su credencial; un competidor
 *   entra a la entrada en calor sólo si su `warmup` lo permite (PLU16).
 */
function stationVerdict(body, zoneScope) {
  const who = personFor(body.code)
  if (!who) return { outcome: 'not_found' }
  const { scopes, ...person } = PEOPLE[who]
  if (body.mode === 'deny') return { outcome: 'denied_by_staff' }
  if (body.mode === 'preview') return { outcome: 'identified', person }
  const opens = person.kind === 'ticket' ? scopes.includes(zoneScope) : zoneScope !== WARMUP || person.warmup.allowed
  return { outcome: opens ? 'checked_in' : 'wrong_zone', person }
}

async function mockStationApi(page, zoneScope) {
  const salt = doorPrivacySalt(EVENT_SLUG)
  const allowlist = {
    privacy: { version: DOOR_PRIVACY_VERSION, salt },
    tickets: [],
    registrations: [
      {
        registrationId: 'demo-reg-1',
        credentialHash: await hashDoorToken(salt, TOKENS.athlete),
        athleteName: PEOPLE.athlete.name,
        // Lo que muestra la lista "por sincronizar": nunca el documento entero.
        documentLast4: '4821',
        category: 'Raw',
        division: 'Open',
        status: 'confirmada',
      },
    ],
    competitorDoorWindow: null,
    serverNow: new Date().toISOString(),
  }
  const snapshot = () => ({ closesAt: '2099-12-07T03:00:00.000Z', serverNow: new Date().toISOString() })

  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const p = url.pathname
    if (p === '/api/tickets/checkin/station/portrait') {
      return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PORTRAIT_SVG })
    }
    if (p === `/api/tickets/checkin/station/${EVENT_SLUG}`) {
      return json(route, { ...snapshot(), zoneScope })
    }
    if (p === `/api/tickets/checkin/station/${EVENT_SLUG}/allowlist`) {
      return json(route, { ...allowlist, serverNow: new Date().toISOString() }, 200, { ETag: '"demo-1"' })
    }
    if (p === '/api/tickets/checkin/station/sync') {
      return json(route, { checkIn: { id: 'demo-sync' }, serverNow: new Date().toISOString() })
    }
    if (p === '/api/tickets/checkin/station' && request.method() === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}')
      return json(route, { ...stationVerdict(body, zoneScope), ...snapshot() })
    }
    // El resto (marcas de UI, telemetría) no hace falta para el puesto.
    return json(route, {})
  })
}

/**
 * Abre el puesto detrás de una portada: un panel vacío tapa la carga y, ya
 * con la app y las fuentes listas, la portada entra en cámara. La parte que
 * continúa otra arranca con su portada quieta (la misma que cerró la anterior),
 * así la unión no se ve.
 */
async function openStation(page, zoneScope, coverHtml, { continued, hold }, startCapture) {
  await page.goto(`${STORYBOOK}/iframe.html?viewMode=story&id=${STATION_STORY[zoneScope]}&globals=theme:light`)
  await page.waitForFunction(() => window.__tut && document.body)
  await cover(page, continued ? coverHtml : '', 0, { instant: true })
  await page.waitForSelector('.admin-checkin-scanner__viewport-wrap, .admin-checkin-scanner__manual', { timeout: 60_000 })
  await loadBrandFonts(page)
  await page.evaluate(() => window.scrollTo(0, 0))
  await startCapture()
  if (!continued) await cover(page, coverHtml)
  await pause(page, hold)
}

const scanner = (page) => page.locator('.admin-checkin-scanner__viewport-wrap')
const verdict = (page) => page.locator('.station-result__verdict')
const ficha = (page) => page.locator('.station-result__body')
const portrait = (page) => page.locator('.station-result__portrait')
const personName = (page) => page.locator('.station-result__who')
const warmupLine = (page) => page.locator('.station-result__fact[data-allowed]')
const confirmButton = (page) => page.getByRole('button', { name: /confirmar ingreso/i })
const rejectButton = (page) => page.getByRole('button', { name: /^no pasa$/i })
const codeTab = (page) =>
  page.locator('.segmented-switch--checkin').getByRole('button', { name: /código|manual/i }).or(
    page.locator('.segmented-switch--checkin [role="radio"], .segmented-switch--checkin [role="tab"]').filter({ hasText: /código|manual/i }),
  ).first()
const codeInput = (page) => page.locator('#admin-checkin-manual')
const verifyButton = (page) => page.getByRole('button', { name: /^verificar$/i })
const pendingChip = (page) => page.locator('.door-pending-sync__chip')
const pendingPanel = (page) => page.locator('.door-pending-sync__panel')
const header = (page) => page.locator('.checkin-app__top')
const outcome = (page, value) => page.locator(`.station-result[data-outcome="${value}"]`).waitFor({ timeout: 10_000 })

/** Confirma la ficha abierta y espera el verde. */
async function admit(page, chapter, n, before, after) {
  await step(page, chapter, n, before, confirmButton(page), { hold: 1400 })
  await tap(page, confirmButton(page), { after: 800 })
  await outcome(page, 'checked_in')
  await step(page, chapter, n, after, verdict(page), { hold: 2200 })
}

/* ── Capítulos: una idea por paso, el foco en un solo lugar ──────────────
 * Primero lo básico (escanear y confirmar), después uno por tipo de QR (qué
 * abre cada uno y qué se mira) y uno por situación del puesto. */
const CHAPTERS = {
  scan: {
    ...copy('scan'),
    group: 'Primero',
    rule: 'Azul: cotejá. Verde: entró.',
    steps: 4,
    camera: 'athlete',
    async run(page) {
      await step(page, this, 1, 'Apuntá la cámara al QR.', scanner(page), { hold: 400 })
      await confirmButton(page).waitFor({ timeout: 25_000 })
      await step(page, this, 2, 'Azul: se leyó, pero todavía no entró.', verdict(page))
      await step(page, this, 3, 'Mirá la foto, el nombre y la credencial.', ficha(page))
      await step(page, this, 4, 'Si coincide, tocá Confirmar ingreso.', confirmButton(page), { hold: 1500 })
      await tap(page, confirmButton(page), { after: 800 })
      await outcome(page, 'checked_in')
      await step(page, this, 4, 'Verde: entró. El QR sigue en cámara y no se vuelve a leer.', verdict(page), { hold: 3200 })
      if (await confirmButton(page).isVisible().catch(() => false)) {
        throw new Error('El mismo QR reabrió la ficha después de confirmar')
      }
    },
  },

  athlete: {
    ...copy('athlete'),
    group: 'Tipo de QR',
    credential: {
      file: 'credencial-atleta',
      opens: sentences(CREDENTIAL.athlete.opens, 2),
      checks: CREDENTIAL.athlete.checks[2],
    },
    rule: 'La cara, la de la foto. En calor, solo si dice Sí.',
    steps: 5,
    parts: [
      {
        zoneScope: GATE,
        camera: 'athlete',
        context: 'QR de atleta · Puerta general',
        async run(page) {
          await step(page, this, 1, 'Puerta general: escaneá el QR de su cuenta.', scanner(page), { hold: 400 })
          await confirmButton(page).waitFor({ timeout: 25_000 })
          await step(page, this, 2, 'La ficha dice Competidor y trae su foto.', ficha(page))
          await step(page, this, 2, 'Cotejá la cara con la foto.', portrait(page))
          await admit(page, this, 3, 'Si es la misma persona, confirmá.', 'Verde: entró.')
        },
      },
      {
        zoneScope: WARMUP,
        camera: 'athlete',
        context: 'QR de atleta · Entrada en calor',
        cover: {
          kicker: 'Entrada en calor',
          title: 'Mismo QR, una línea más',
          text: 'Acá pasa solo si la ficha dice Sí.',
        },
        async run(page) {
          await step(page, this, 4, 'Escaneá el mismo QR.', scanner(page), { hold: 400 })
          await confirmButton(page).waitFor({ timeout: 25_000 })
          await step(page, this, 4, 'Mirá la línea Entrada en calor: dice Sí.', warmupLine(page))
          await step(page, this, 4, 'Si dijera No, tocá No pasa.', rejectButton(page))
          await admit(page, this, 5, 'Dice Sí y es la de la foto: confirmá.', 'Entró a la entrada en calor.')
        },
      },
    ],
  },

  coach: {
    ...copy('coach'),
    group: 'Tipo de QR',
    credential: {
      file: 'credencial-entrenador',
      opens: CREDENTIAL.coach.opens,
      checks: CREDENTIAL.coach.checks[1],
    },
    rule: 'Espectador: puerta general. ENTRENADOR: entrada en calor.',
    steps: 5,
    parts: [
      {
        zoneScope: GATE,
        camera: 'coachGate',
        context: 'QR Espectador · Puerta general',
        async run(page) {
          await step(page, this, 1, 'Puerta general: escaneá el QR Espectador.', scanner(page), { hold: 400 })
          await confirmButton(page).waitFor({ timeout: 25_000 })
          await step(page, this, 2, 'No trae foto: cotejá el nombre.', personName(page))
          await step(page, this, 2, 'Vale aunque la haya comprado otra persona.', personName(page))
          await step(page, this, 3, 'En la puerta general, la línea Entrada en calor no cuenta.', warmupLine(page))
          await admit(page, this, 3, 'Si coincide, confirmá.', 'Verde: entró.')
        },
      },
      {
        zoneScope: WARMUP,
        camera: 'coach',
        context: 'QR ENTRENADOR · Entrada en calor',
        cover: {
          kicker: 'Entrada en calor',
          title: 'Acá va el QR ENTRENADOR',
          text: 'Es el otro QR de la misma entrada.',
        },
        async run(page) {
          await step(page, this, 4, 'Escaneá el QR ENTRENADOR.', scanner(page), { hold: 400 })
          await confirmButton(page).waitFor({ timeout: 25_000 })
          await step(page, this, 4, 'Dice ENTRENADOR y Entrada en calor: Sí.', ficha(page))
          await admit(page, this, 5, 'Mismo nombre: confirmá.', 'Entró a la entrada en calor.')
        },
      },
    ],
  },

  spectator: {
    ...copy('spectator'),
    group: 'Tipo de QR',
    credential: {
      file: 'credencial-espectador',
      opens: CREDENTIAL.spectator.opens,
      checks: CREDENTIAL.spectator.checks[1],
    },
    rule: 'Entrada general: solo la puerta general.',
    steps: 5,
    parts: [
      {
        zoneScope: GATE,
        camera: 'spectator',
        context: 'Entrada general · Puerta general',
        async run(page) {
          await step(page, this, 1, 'Puerta general: escaneá la entrada.', scanner(page), { hold: 400 })
          await confirmButton(page).waitFor({ timeout: 25_000 })
          await step(page, this, 2, 'Dice Entrada general. No trae foto.', ficha(page))
          await step(page, this, 2, 'Cotejá el nombre de la entrada.', personName(page))
          await step(page, this, 3, 'En la puerta general, la línea Entrada en calor no cuenta.', warmupLine(page))
          await admit(page, this, 3, 'Si coincide, confirmá.', 'Verde: entró.')
        },
      },
      {
        zoneScope: WARMUP,
        camera: 'spectator',
        context: 'Entrada general · Entrada en calor',
        // La ficha ya está en pantalla cuando se va la portada.
        qrDelay: 1,
        cover: {
          kicker: 'Entrada en calor',
          title: 'La entrada general no pasa',
          text: 'Si llega hasta acá, la mandás a la puerta general.',
        },
        async run(page) {
          await confirmButton(page).waitFor({ timeout: 25_000 })
          await step(page, this, 4, 'La línea Entrada en calor dice No.', warmupLine(page))
          await step(page, this, 5, 'Tocá No pasa.', rejectButton(page), { hold: 1300 })
          await tap(page, rejectButton(page), { after: 700 })
          await step(page, this, 5, 'No se registró nada.', verdict(page))
          await step(page, this, 5, 'Mandala a la puerta general.', ficha(page), { hold: 2400 })
        },
      },
    ],
  },

  manual: {
    ...copy('manual'),
    group: 'Cuando algo no sale',
    rule: 'Código o QR: la misma ficha. Sin QR ni código: a la mesa.',
    steps: 5,
    camera: 'empty',
    async run(page) {
      await step(page, this, 1, 'Tocá Código.', codeTab(page), { hold: 1400 })
      await tap(page, codeTab(page), { after: 400 })
      await step(page, this, 2, GUIDE.chapters.manual.steps[1], codeInput(page), { hold: 4000 })
      await type(page, codeInput(page), 'K4M7QP')
      await step(page, this, 3, 'Tocá Verificar.', verifyButton(page), { hold: 1200 })
      await tap(page, verifyButton(page), { after: 800 })
      await step(page, this, 3, 'Aparece la misma ficha que con el QR.', ficha(page))
      await step(page, this, 4, 'Confirmá el ingreso.', confirmButton(page), { hold: 1300 })
      await tap(page, confirmButton(page), { after: 800 })
      await step(page, this, 4, 'Listo: entró.', verdict(page), { hold: 2000 })
      await step(page, this, 5, GUIDE.chapters.manual.steps[4], codeInput(page), { hold: 4400 })
    },
  },

  reject: {
    ...copy('reject'),
    group: 'Cuando algo no sale',
    rule: 'Ante la duda, No pasa: no se registra nada.',
    steps: 4,
    camera: 'athlete',
    qrDelay: 1,
    async run(page) {
      await confirmButton(page).waitFor({ timeout: 25_000 })
      await step(page, this, 1, 'La ficha muestra a otra persona.', ficha(page))
      await step(page, this, 2, 'Tocá No pasa.', rejectButton(page), { hold: 1400 })
      await tap(page, rejectButton(page), { after: 700 })
      await step(page, this, 2, 'No se registró nada.', verdict(page), { hold: 2200 })
      await focus(page, null)
      await tap(page, codeTab(page), { after: 400 })
      await type(page, codeInput(page), 'H3N6VB')
      await tap(page, verifyButton(page), { after: 900 })
      await outcome(page, 'not_found')
      await step(page, this, 3, 'Si el código no es de este evento, el puesto lo rechaza solo.', verdict(page), { hold: 3000 })
      await step(page, this, 4, 'Derivá a la mesa de acreditación.', verdict(page), { hold: 2400 })
    },
  },

  offline: {
    ...copy('offline'),
    group: 'Cuando algo no sale',
    rule: 'Sin señal se sigue. No salgas hasta que se envíe todo.',
    steps: 5,
    // El QR entra a cuadro recién cuando el teléfono ya está sin señal.
    camera: 'athlete',
    qrDelay: 10.4,
    // Se graba en la puerta general: es donde más se usa la lista sin señal.
    zoneScope: GATE,
    async run(page, context) {
      await context.setOffline(true)
      await page.evaluate(() => window.dispatchEvent(new Event('offline')))
      await pause(page, 600)
      await step(page, this, 1, 'Se corta la señal: arriba a la derecha aparece Sin conexión.', pendingChip(page), { hold: 2600 })
      await focus(page, null)
      await step(page, this, 2, 'Seguí escaneando como siempre.', scanner(page), { hold: 400 })
      await confirmButton(page).waitFor({ timeout: 30_000 })
      await step(page, this, 2, 'La ficha sale de la lista del teléfono.', ficha(page))
      await step(page, this, 2, 'Si coincide, confirmá.', confirmButton(page), { hold: 1400 })
      await tap(page, confirmButton(page), { after: 900 })
      await step(page, this, 3, 'Verde punteado: pasa y queda guardado.', verdict(page), { hold: 2200 })
      await step(page, this, 3, 'El número de arriba cuenta cuántos faltan enviar.', pendingChip(page), { hold: 2400 })
      await step(page, this, 4, 'Tocalo para ver quiénes son.', pendingChip(page), { hold: 1200 })
      await tap(page, pendingChip(page), { after: 500 })
      await step(page, this, 4, 'Nombre, últimos cuatro del DNI y hora.', pendingPanel(page), { hold: 3200 })
      await tap(page, page.getByRole('button', { name: /cerrar lista/i }), { after: 400 })
      await context.setOffline(false)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await step(page, this, 5, 'Vuelve la señal: se envían solos.', header(page), { hold: 600 })
      await page.locator('.door-pending-sync').waitFor({ state: 'detached', timeout: 30_000 })
      await step(page, this, 5, 'El número desapareció: todo enviado. Recién ahí podés salir.', header(page), { hold: 3000 })
    },
  },
}
const CHAPTER_COUNT = Object.keys(CHAPTERS).length

/* ── Cámara falsa: fondo neutro y el QR de cada credencial ─────────────────
 * El QR entra a cuadro a los `qrAt` segundos de abrirse la cámara: se calcula
 * por parte (portada + un respiro), para que la primera frase ("Apuntá la
 * cámara") se lea antes de que aparezca la ficha. */
// Segundos entre que la cámara arranca y que la portada empieza a contar.
const CAMERA_LEAD = 0.6
async function buildFakeCamera(dir) {
  const qrFile = async (name, text) => {
    const file = path.join(dir, `${name}.png`)
    await QRCode.toFile(file, text, { margin: 2, width: 260, color: { dark: '#111111', light: '#ffffff' } })
    return file
  }
  const empty = path.join(dir, 'camera-empty.y4m')
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=0x2b2e33:s=480x480:d=4:r=15',
    '-pix_fmt', 'yuv420p', empty,
  ])
  // El pase del atleta lleva la URL de su credencial; una entrada, su token.
  const qr = { athlete: await qrFile('qr-athlete', `https://www.pluarg.com/?credencial=${TOKENS.athlete}`) }
  for (const who of ['coachGate', 'coach', 'spectator']) qr[who] = await qrFile(`qr-${who}`, TOKENS[who])
  const made = new Map()
  return (who, qrAt) => {
    if (who === 'empty') return empty
    const seconds = qrAt.toFixed(1)
    const key = `${who}@${seconds}`
    if (!made.has(key)) {
      const file = path.join(dir, `camera-${who}-${seconds.replace('.', '_')}.y4m`)
      execFileSync('ffmpeg', [
        '-y', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'color=c=0x2b2e33:s=480x480:d=60:r=15',
        '-i', qr[who],
        '-filter_complex', `[0][1]overlay=(W-w)/2:(H-h)/2:enable='gte(t,${seconds})'`,
        '-pix_fmt', 'yuv420p', file,
      ])
      made.set(key, file)
    }
    return made.get(key)
  }
}

async function launch(cameraFile) {
  const browser = await chromium.launch({
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${cameraFile}`,
    ],
  })
  const context = await browser.newContext({
    viewport: SIZE,
    deviceScaleFactor: SCALE,
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    permissions: ['camera'],
    colorScheme: 'light',
    hasTouch: false,
  })
  return { browser, context }
}

/**
 * Una parte de un capítulo, en un puesto. Termina con `closing` en pantalla:
 * la regla del capítulo o la portada de la parte siguiente.
 */
async function recordPart(name, chapter, part, cameraFor, opening, closing) {
  const zoneScope = part.zoneScope ?? WARMUP
  // El QR entra a cuadro un respiro después de que se va la portada.
  const qrAt = CAMERA_LEAD + opening.hold / 1000 + 0.7 + (part.qrDelay ?? 2.4)
  const { browser, context } = await launch(cameraFor(part.camera, qrAt))
  await context.addInitScript(OVERLAY)
  await context.addInitScript(STATION_SKIN)
  // El aviso de primera vez no es parte del flujo que se explica.
  await context.addInitScript(() => {
    window.localStorage.setItem('plu:station-tutorial:watched', '["scan"]')
  })
  try {
    const page = await context.newPage()
    // Sin HMR: otra sesión editando el repo no recarga la story en medio de la toma.
    await page.routeWebSocket(/.*/, (ws) => ws.close())
    await mockStationApi(page, zoneScope)
    page.on('pageerror', (error) => console.error('pageerror', error.message))
    let stop = null
    let startedAt = 0
    await openStation(page, zoneScope, opening.html, opening, async () => {
      stop = await startScreencast(page, SIZE)
      startedAt = Date.now()
    })
    // Póster: la portada ya asentada, antes de que empiece a irse.
    const coverAt = Math.max(0, (Date.now() - startedAt) / 1000 - 0.5)
    // La banda entra con el rótulo ya puesto: qué QR y qué puerta.
    chapter.context = part.context ?? chapter.title
    await page.evaluate(([label, total]) => window.__tut.context(label, total), [chapter.context, chapter.steps])
    await page.evaluate(() => window.__tut.hideCard())
    await pause(page, 700)
    await part.run.call(chapter, page, context).catch(async (error) => {
      // Lo que se veía cuando el capítulo se trabó, para no adivinar.
      const shot = path.join(tmpdir(), `station-tutorial-${name}-error.png`)
      await page.screenshot({ path: shot }).catch(() => {})
      console.error(`Captura del error: ${shot}`)
      throw error
    })
    await focus(page, null)
    await pause(page, 300)
    await cover(page, closing.html, closing.hold)
    return { capture: await stop(), coverAt }
  } finally {
    // Siempre cerrar: un Chromium vivo deja tomados los archivos de la cámara.
    await browser.close()
  }
}

async function record(name, chapter, index, cameraFor) {
  const parts = chapter.parts ?? [{ camera: chapter.camera, zoneScope: chapter.zoneScope, run: chapter.run, qrDelay: chapter.qrDelay }]
  const captures = []
  let posterAt = 0
  for (const [i, part] of parts.entries()) {
    const next = parts[i + 1]
    const zone = part.zoneScope ?? WARMUP
    const opening = i === 0
      ? { html: chapterCover(chapter, index), hold: chapter.credential ? HOLD.credentialCover : HOLD.cover }
      : { html: zoneCover(chapter, parts[i - 1].zoneScope ?? WARMUP, part), hold: HOLD.zoneIn, continued: true }
    const closing = next
      ? { html: zoneCover(chapter, zone, next), hold: HOLD.zoneOut }
      : { html: ruleCover(chapter), hold: HOLD.rule }
    const { capture, coverAt } = await recordPart(name, chapter, part, cameraFor, opening, closing)
    if (i === 0) posterAt = coverAt
    captures.push(capture)
  }
  const capture = joinCaptures(captures)
  const webm = path.join(OUT_DIR, `${name}.webm`)
  // crf 36 en dos pasadas: el texto se ve igual que antes y las transiciones
  // no inflan el archivo.
  encode(capture, webm, SIZE, { crf: 36 })
  // El mismo capítulo en H.264: el iPhone no reproduce WebM.
  encode(capture, path.join(OUT_DIR, `${name}.mp4`), SIZE, { codec: 'h264' })
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-ss', posterAt.toFixed(2), '-i', webm,
    '-frames:v', '1', '-q:v', '3', path.join(OUT_DIR, `${name}.jpg`),
  ])
  const kb = Math.round(statSync(webm).size / 1024)
  console.log(`✓ ${name}: public/tutorials/seguridad/${name}.webm (${capture.frames.length} cuadros, ${kb} KB)`)
}

/** Lo que muestra la gente en la fila: las pantallas reales, en un teléfono. */
async function captureCredentials(cameraFor) {
  const shots = [
    ['credencial-atleta', 'ui-credentialdoorpass--listo', 'dark'],
    ['credencial-entrenador', 'demo-puestoseguridad--credencial-entrenador', 'light'],
    ['credencial-espectador', 'demo-puestoseguridad--credencial-espectador', 'light'],
  ]
  const { browser, context } = await launch(cameraFor('empty'))
  // Solo por las fuentes: la credencial sale en Poppins, como en el teléfono.
  await context.addInitScript(STATION_SKIN)
  try {
    for (const [file, id, theme] of shots) {
      const page = await context.newPage()
      await page.routeWebSocket(/.*/, (ws) => ws.close())
      await page.goto(`${STORYBOOK}/iframe.html?viewMode=story&id=${id}&globals=theme:${theme}`)
      await page.waitForSelector('img[src^="data:image"]', { timeout: 60_000 })
      await loadBrandFonts(page)
      // Que el reloj en vivo y el anillo ya estén andando, y las entradas asentadas.
      await pause(page, 2500)
      // WebP: un 60 % menos que el JPEG con el texto igual de nítido.
      const png = await page.screenshot({ type: 'png' })
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'png_pipe', '-i', '-',
        '-c:v', 'libwebp', '-quality', '75', path.join(OUT_DIR, `${file}.webp`)], { input: png })
      await page.close()
      console.log(`✓ ${file}: public/tutorials/seguridad/${file}.webp`)
    }
  } finally {
    await browser.close()
  }
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true })
  const workDir = mkdtempSync(path.join(tmpdir(), 'station-tutorial-'))
  try {
    const cameraFor = await buildFakeCamera(workDir)
    // Primero las credenciales: las portadas de cada tipo de QR las muestran.
    if (!ONLY || ONLY.has('credentials')) await captureCredentials(cameraFor)
    for (const [index, name] of Object.keys(CHAPTERS).entries()) {
      if (ONLY && !ONLY.has(name)) continue
      await record(name, CHAPTERS[name], index + 1, cameraFor)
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
