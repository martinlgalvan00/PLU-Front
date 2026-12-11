#!/usr/bin/env node
/**
 * Graba el tutorial del puesto de Seguridad (botón Tutorial de
 * SecurityStationPage) sobre la pantalla real, con personas ficticias.
 *
 *   1. Levantar Storybook:  npx storybook dev -p 6007 --no-open
 *   2. Grabar:              node scripts/record-station-tutorial.mjs
 *
 * Sale a public/tutorials/seguridad/:
 * - <capítulo>.webm + .mp4 (H.264 + AAC, para iPhone y WhatsApp) + <capítulo>.jpg (póster):
 *   shift (el turno entero), scan, athlete, coach, spectator (uno por tipo de QR), manual,
 *   reject, states (cada pantalla de rechazo) y offline. Llevan los pitidos reales del
 *   puesto (scripts/lib/tutorialSfx.mjs).
 * - credencial-atleta.webp, credencial-entrenador.webp y
 *   credencial-espectador.webp: lo que muestra la gente en la fila (sección
 *   "Cómo se ven las credenciales").
 * Requiere ffmpeg en el PATH (cámara simulada, sonido y póster). La cámara filma
 * el teléfono de cada persona con su pantalla real (story CredencialPersona y el
 * pase del atleta) entrando a cuadro, como en la puerta.
 * Para WhatsApp: después, scripts/export-station-tutorial-whatsapp.mjs.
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
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import jsQR from 'jsqr'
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
import { SFX_HOOK, captureSeconds, muxAudio, placeSfx, renderSfx, takeSfx } from './lib/tutorialSfx.mjs'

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
  // Sin cambio de puerta (capítulo "Tu turno") no hay ruta que mostrar.
  const route = from === part.zoneScope
    ? ''
    : `<div class="route"><span>${esc(ZONE_NAME[from])}</span><i>→</i><b>${esc(ZONE_NAME[part.zoneScope])}</b></div>`
  return `<span class="k">${esc(route ? chapter.title : part.cover.kicker ?? chapter.title)}</span>
    ${route}
    <h1 class="t">${esc(part.cover.title)}</h1><span class="r"></span>
    <p class="s">${esc(part.cover.text)}</p>${FOOT}`
}

const ruleCover = (chapter) =>
  `<span class="k">Para recordar · ${esc(chapter.title)}</span>
   <h1 class="t is-rule">${esc(chapter.rule)}</h1><span class="r"></span>${FOOT}`

/* Los colores del veredicto, los mismos tokens que la tarjeta del puesto. */
const TONE = {
  brand: 'var(--admin-brand, #194f91)',
  success: 'var(--admin-status-success, #1f7a4d)',
  warning: 'var(--admin-status-warning, #b7791f)',
  danger: 'var(--admin-status-danger, #c0392b)',
}

/**
 * Un resultado del puesto (capítulo "Cada pantalla"): el color con su nombre,
 * cuándo aparece y qué se hace. Los textos son los de la guía
 * (securityGate.station.guide.sounds), los mismos que se leen debajo del video.
 */
function stateCover(chapter, part) {
  const [label, when] = GUIDE.sounds[part.outcome]
  const [color, name] = label.split(' · ')
  return `<span class="k"><i class="dot" style="background:${TONE[part.tone]}"></i>${esc(color)} · ${esc(part.verdict)}</span>
    <h1 class="t">${esc(name.charAt(0).toUpperCase() + name.slice(1))}</h1><span class="r"></span>
    <p class="s"><b>Cuándo aparece:</b> ${esc(when)}</p>${FOOT}`
}

/** Cierre del capítulo de resultados: los cinco colores y qué hacer con cada uno. */
const legendCover = () => `<span class="k">Para recordar · Los colores</span>
  <ul class="legend">
    ${GUIDE.legend
      .map(([tone, color, meaning]) =>
        `<li><i class="dot${tone === 'offline' ? ' is-dashed' : ''}" style="--c:${TONE[tone === 'offline' ? 'success' : tone]}"></i><b>${esc(color)}</b><span>${esc(meaning)}</span></li>`)
      .join('')}
  </ul>${FOOT}`

/** Cierre de "Tu turno": los cinco pasos del turno, numerados. */
const checklistCover = () => `<span class="k">Para recordar · Tu turno</span>
  <ol class="legend is-steps">
    ${GUIDE.checklist
      .map(([title, text], i) => `<li><i class="num">${i + 1}</i><b>${esc(title)}</b><span>${esc(text)}</span></li>`)
      .join('')}
  </ol>${FOOT}`

/* ── Ritmo ───────────────────────────────────────────────────────────────
 * Las portadas con ficha se leen más: título, qué abre y qué mirar. */
const HOLD = {
  cover: 3000,
  credentialCover: 5200,
  zoneOut: 1700,
  zoneIn: 2200,
  rule: 3400,
  // Tarjeta de un resultado: color, nombre y cuándo aparece (una o dos líneas).
  state: 3800,
  legend: 7000,
  checklist: 8500,
}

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
  // Capítulo "Cada pantalla": una credencial por cada rechazo del servidor.
  used: 'e8888888-8888-4888-8888-888888888888',
  unpaid: 'e9999999-9999-4999-8999-999999999999',
  expired: 'eaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  otherEvent: 'ebbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
}
// El QR de 'unknown' (f0f0f0f0-…, en la story CredencialPersona) no es de
// nadie: el servidor no lo encuentra.
// Entrada general de alguien ficticio, para los rechazos.
const generalTicket = (name) => ({
  kind: 'ticket',
  name,
  credential: 'Entrada general',
  detail: 'PÚBLICO GENERAL 1 DÍA',
  warmup: { allowed: false, reason: 'not_included' },
  portrait: null,
  scopes: [GATE],
})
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
  // `early`: rechazo que el servidor ya da al leer el QR (stationPreviewVerdict);
  // `late`: el que recién da al confirmar (la vigencia la decide el ingreso).
  used: {
    ...generalTicket('Paula Méndez'),
    early: 'already_used',
    previous: () => ({ at: new Date(Date.now() - 38 * 60_000).toISOString(), gate: 'Puerta general' }),
  },
  unpaid: { ...generalTicket('Nicolás Paz'), early: 'not_ready' },
  expired: { ...generalTicket('Julieta Sosa'), late: 'expired' },
  // De otro torneo: el servidor corta antes de leer a la persona.
  otherEvent: { ...generalTicket('Martín Ruiz'), early: 'other_event', person: false },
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
 * El veredicto del servidor para el puesto de `zoneScope`, con las mismas
 * reglas que `POST /api/tickets/checkin/station`:
 * - preview: identifica sin registrar, salvo los rechazos seguros que el
 *   servidor ya adelanta (stationPreviewVerdict): sin pago, ya entró hoy y
 *   credencial que no abre esta zona (una entrada sin el scope, o un
 *   competidor sin turno en la entrada en calor) salen directo, sin ficha.
 * - deny: "No pasa" queda en la auditoría; no devuelve a la persona.
 * - commit: lo que el preview no decide (la vigencia) recién acá.
 */
function stationVerdict(body, zoneScope) {
  const who = personFor(body.code)
  if (!who) return { outcome: 'not_found' }
  const { scopes, early, late, previous, person: withPerson, ...person } = PEOPLE[who]
  if (early === 'other_event') return { outcome: early }
  if (body.mode === 'deny') return { outcome: 'denied_by_staff' }
  const opens = person.kind === 'ticket' ? scopes.includes(zoneScope) : zoneScope !== WARMUP || person.warmup.allowed
  const found = withPerson === false ? {} : { person }
  if (body.mode === 'preview') {
    if (early) return { outcome: early, ...found, ...(previous ? { previous: previous() } : {}) }
    return { outcome: opens ? 'identified' : 'wrong_zone', ...found }
  }
  if (late) return { outcome: late, ...found }
  return { outcome: opens ? 'checked_in' : 'wrong_zone', ...found }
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
        // Misma forma que la lista real del puesto (stationCheckinAllowlist):
        // sin huella ni últimos cuatro del documento ni número de socio.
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
// La pantalla de ingreso (capítulo "Tu turno"): el código de puerta del mail.
const GATE_LOGIN = { story: 'demo-puestoseguridad--ingreso-puerta', ready: '.security-gate__code-input' }

async function openStation(page, zoneScope, coverHtml, { continued, hold }, startCapture, screen = null) {
  const story = screen?.story ?? STATION_STORY[zoneScope]
  await page.goto(`${STORYBOOK}/iframe.html?viewMode=story&id=${story}&globals=theme:light`)
  await page.waitForFunction(() => window.__tut && document.body)
  await cover(page, continued ? coverHtml : '', 0, { instant: true })
  await page.waitForSelector(screen?.ready ?? '.admin-checkin-scanner__viewport-wrap, .admin-checkin-scanner__manual', { timeout: 60_000 })
  await loadBrandFonts(page)
  await page.evaluate(() => window.scrollTo(0, 0))
  await startCapture()
  if (!continued) await cover(page, coverHtml)
  await pause(page, hold)
}

const scanner = (page) => page.locator('.admin-checkin-scanner__viewport-wrap')
const verdict = (page) => page.locator('.station-result__verdict')
// Qué hacer, debajo del veredicto (admin.checkin.scanner.next.*).
const nextLine = (page) => page.locator('.station-result__next')
const stationName = (page) => page.locator('.checkin-app__brand-copy')
const soundToggle = (page) => page.getByRole('button', { name: /sonido al escanear/i })
const exitButton = (page) => page.locator('.checkin-app__top-actions').getByRole('button', { name: /^salir$/i })
const doorCodeInput = (page) => page.locator('.security-gate__code-input')
// "Ingresó a las 11:05 por Puerta general".
const previousLine = (page) => page.locator('.station-result__fact').filter({ hasText: /ingresó a las/i })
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
  /* El turno entero en un minuto: entrar, revisar, escanear y confirmar, qué
   * hacer si no es verde y cómo cerrar. Cierra con los cinco pasos. */
  shift: {
    ...copy('shift'),
    group: 'Empezá acá',
    checklist: true,
    steps: 5,
    parts: [
      {
        screen: GATE_LOGIN,
        zoneScope: GATE,
        camera: 'empty',
        context: 'Entrar al puesto',
        async run(page) {
          await step(page, this, 1, 'Abrí el link del mail: entrás directo a tu puesto.', null, { hold: 2600 })
          await step(page, this, 1, 'Si no abre, tipeá el código de puerta del mail.', doorCodeInput(page), { hold: 1800 })
          await type(page, doorCodeInput(page), 'K4M7QP')
          await step(page, this, 1, 'Al completarlo, entrás solo.', doorCodeInput(page), { hold: 2000 })
        },
      },
      {
        zoneScope: GATE,
        camera: 'athlete',
        context: 'Antes de abrir la puerta',
        // El QR entra recién después de revisar puesto, sonido y cámara.
        qrDelay: 9.6,
        cover: { kicker: 'Ya en el puesto', title: 'Antes de abrir, revisá tres cosas', text: 'Tu puesto, el sonido y la cámara.' },
        async run(page) {
          await step(page, this, 2, 'Arriba dice tu puesto: fijate que sea el tuyo.', stationName(page), { hold: 2400 })
          await step(page, this, 2, 'Sonido prendido y volumen alto: cada color suena distinto.', soundToggle(page), { hold: 2600 })
          await step(page, this, 2, 'Tiene que decir Cámara lista.', scanner(page), { hold: 1800 })
          await step(page, this, 3, 'Apuntá al QR de cada persona.', scanner(page), { hold: 400 })
          await confirmButton(page).waitFor({ timeout: 25_000 })
          await step(page, this, 3, 'Azul: cotejá la cara o el nombre.', ficha(page))
          await admit(page, this, 3, 'Si coincide, tocá Confirmar ingreso.', 'Verde: pasa. Seguí con el siguiente.')
        },
      },
      {
        zoneScope: GATE,
        camera: 'used',
        context: 'Si no sale verde',
        qrDelay: 0.3,
        cover: { kicker: 'Si no sale verde', title: 'No pasa por acá', text: 'La pantalla te dice por qué y qué hacer.' },
        async run(page) {
          await outcome(page, 'already_used')
          await step(page, this, 4, 'Rojo o ámbar: no pasa por esta puerta.', verdict(page), { hold: 2300 })
          await step(page, this, 4, 'Leé la línea de abajo: te dice qué hacer. Ante la duda, a la mesa.', nextLine(page), { hold: 3600 })
          await step(page, this, 5, 'Si se corta la señal, seguí igual: el puesto guarda todo.', stationName(page), { hold: 2800 })
          await step(page, this, 5, 'Al terminar: sin ningún número arriba a la derecha, tocá Salir.', exitButton(page), { hold: 3200 })
        },
      },
    ],
  },

  scan: {
    ...copy('scan'),
    group: 'Lo básico',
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
          await step(page, this, 4, 'Si hoy no compite ni entrena, el puesto lo frena solo, en ámbar.', warmupLine(page))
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
          text: 'El puesto la frena solo: no hay nada que confirmar.',
        },
        async run(page) {
          await outcome(page, 'wrong_zone')
          // Todo dentro de los 8 s que el resultado queda en pantalla.
          await step(page, this, 4, 'Ámbar: no abre esta zona. No hay ficha para confirmar.', verdict(page), { hold: 3000 })
          await step(page, this, 5, 'No se registró nada: mandala a la puerta general.', nextLine(page), { hold: 3000 })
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

  /* Un resultado por parte: antes, la tarjeta con su color y cuándo aparece;
   * después, la pantalla real y qué se hace. Cierra con el mapa de colores. */
  states: {
    ...copy('states'),
    group: 'Cuando algo no sale',
    legend: true,
    steps: 6,
    parts: [
      {
        outcome: 'wrong_zone',
        tone: 'warning',
        verdict: 'No pasa por acá',
        zoneScope: WARMUP,
        camera: 'spectator',
        context: 'Ámbar · Entrada en calor',
        async run(page) {
          await outcome(page, 'wrong_zone')
          await step(page, this, 1, 'Una entrada general en la entrada en calor: el puesto la frena solo.', verdict(page), { hold: 2700 })
          await step(page, this, 1, `Qué hacés: ${GUIDE.sounds.wrong_zone[2]}`, nextLine(page), { hold: 3300 })
        },
      },
      {
        outcome: 'already_used',
        tone: 'danger',
        verdict: 'No pasa',
        zoneScope: GATE,
        camera: 'used',
        context: 'Rojo · Puerta general',
        async run(page) {
          await outcome(page, 'already_used')
          await step(page, this, 2, 'Ese QR ya entró hoy: te dice a qué hora y por qué puerta.', previousLine(page), { hold: 2900 })
          await step(page, this, 2, `Qué hacés: ${GUIDE.sounds.already_used[2]}`, nextLine(page), { hold: 3300 })
        },
      },
      {
        outcome: 'not_ready',
        tone: 'danger',
        verdict: 'No pasa',
        zoneScope: GATE,
        camera: 'unpaid',
        context: 'Rojo · Puerta general',
        async run(page) {
          await outcome(page, 'not_ready')
          await step(page, this, 3, 'Existe, pero no está habilitada: pago sin acreditar, inscripción sin confirmar o afiliación vencida.', verdict(page), { hold: 2600 })
          await step(page, this, 3, `Qué hacés: ${GUIDE.sounds.not_ready[2]}`, nextLine(page), { hold: 2800 })
        },
      },
      {
        outcome: 'expired',
        tone: 'danger',
        verdict: 'No pasa',
        zoneScope: GATE,
        camera: 'expired',
        context: 'Rojo · Puerta general',
        async run(page) {
          await confirmButton(page).waitFor({ timeout: 25_000 })
          await step(page, this, 4, 'Este se ve como siempre: azul, cotejá y confirmá.', ficha(page))
          await tap(page, confirmButton(page), { after: 800 })
          await outcome(page, 'expired')
          await step(page, this, 4, 'Al confirmar, el puesto revisa la fecha: ya no vale.', verdict(page), { hold: 2700 })
          await step(page, this, 4, `Qué hacés: ${GUIDE.sounds.expired[2]}`, nextLine(page), { hold: 2800 })
        },
      },
      {
        outcome: 'other_event',
        tone: 'danger',
        verdict: 'No pasa',
        zoneScope: GATE,
        camera: 'otherEvent',
        context: 'Rojo · Puerta general',
        async run(page) {
          await outcome(page, 'other_event')
          await step(page, this, 5, 'Es una entrada de otro torneo.', verdict(page), { hold: 2400 })
          await step(page, this, 5, `Qué hacés: ${GUIDE.sounds.other_event[2]}`, nextLine(page), { hold: 2800 })
        },
      },
      {
        outcome: 'not_found',
        tone: 'danger',
        verdict: 'No pasa',
        zoneScope: GATE,
        camera: 'unknown',
        context: 'Rojo · Puerta general',
        async run(page) {
          await outcome(page, 'not_found')
          await step(page, this, 6, 'El puesto no conoce este QR.', verdict(page), { hold: 2400 })
          await step(page, this, 6, `Qué hacés: ${GUIDE.sounds.not_found[2]}`, nextLine(page), { hold: 2800 })
        },
      },
    ],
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
      await step(page, this, 4, 'Nombre, si es atleta o entrada, y la hora.', pendingPanel(page), { hold: 3200 })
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
// En "Cada pantalla" no hay frase antes del QR: entra apenas se va la tarjeta.
for (const part of CHAPTERS.states.parts) part.qrDelay ??= 0.3

/* ── Cámara simulada: como en la puerta ────────────────────────────────────
 * Lo que ve el puesto es el teléfono de la persona: su pantalla real (la
 * credencial o la entrada, capturadas de Storybook con personas ficticias)
 * dentro de un teléfono, que entra a cuadro desde abajo, se acerca y queda
 * con el pulso de una mano. Fondo de salón con poca luz y grano de sensor.
 * El puesto lee el QR de esa pantalla, igual que con una persona real.
 *
 * El teléfono entra a los `qrAt` segundos de abrirse la cámara: se calcula
 * por parte (portada + un respiro), para que la primera frase ("Apuntá la
 * cámara") se lea antes de que aparezca la ficha. */
// Segundos entre que la cámara arranca y que la portada empieza a contar.
const CAMERA_LEAD = 0.6
const CAM = 600
// Lo que muestra cada persona: el pase del atleta o su entrada en la billetera.
const PHONE_SCREEN = {
  athlete: { story: 'ui-credentialdoorpass--listo', theme: 'dark' },
  ...Object.fromEntries(
    ['spectator', 'coach', 'coachGate', 'used', 'unpaid', 'expired', 'otherEvent', 'unknown'].map((who) => [
      who,
      { story: 'demo-puestoseguridad--credencial-persona', theme: 'light', args: `who:${who}` },
    ]),
  ),
}

/** Dónde quedó el QR en una imagen (centro y lado, en píxeles), leído con jsQR. */
function locateQr(png) {
  const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', png])
    .toString().trim().split(',').map(Number)
  const rgba = execFileSync('ffmpeg', ['-v', 'error', '-i', png, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 })
  const found = jsQR(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.length), w, h)
  if (!found) throw new Error(`No se encontró el QR en ${png}`)
  const { topLeftCorner: a, topRightCorner: b, bottomLeftCorner: c, bottomRightCorner: d } = found.location
  return {
    x: (a.x + b.x + c.x + d.x) / 4,
    y: (a.y + b.y + c.y + d.y) / 4,
    size: Math.hypot(b.x - a.x, b.y - a.y),
    width: w,
    height: h,
  }
}

/** Fondo y teléfonos: se arman una vez por grabación. */
async function buildScene(dir) {
  const browser = await chromium.launch()
  try {
    // Salón con poca luz: luces cálidas desenfocadas arriba, gente en sombra.
    const bg = path.join(dir, 'scene-bg.png')
    const room = await browser.newPage({ viewport: { width: CAM, height: CAM } })
    await room.setContent(`<body style="margin:0;width:${CAM}px;height:${CAM}px;overflow:hidden;
      background:radial-gradient(60% 45% at 18% 8%, rgba(255,196,120,.55), transparent 70%),
        radial-gradient(40% 30% at 82% 14%, rgba(255,220,170,.45), transparent 70%),
        radial-gradient(70% 60% at 50% 110%, #1b1d22, transparent 70%),
        linear-gradient(180deg, #3a3631 0%, #24252a 55%, #16171b 100%);">
      <div style="position:absolute;left:-60px;bottom:-120px;width:300px;height:420px;border-radius:50% 50% 0 0;background:#121317;filter:blur(18px)"></div>
      <div style="position:absolute;right:-80px;bottom:-140px;width:340px;height:440px;border-radius:50% 50% 0 0;background:#101114;filter:blur(22px)"></div>
    </body>`)
    await room.screenshot({ path: bg })
    await room.close()

    // Cada pantalla real, dentro de un teléfono levemente inclinado.
    const phones = {}
    const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: SCALE, locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' })
    await context.addInitScript(STATION_SKIN)
    for (const [who, screen] of Object.entries(PHONE_SCREEN)) {
      const page = await context.newPage()
      await page.routeWebSocket(/.*/, (ws) => ws.close())
      const args = screen.args ? `&args=${screen.args}` : ''
      await page.goto(`${STORYBOOK}/iframe.html?viewMode=story&id=${screen.story}&globals=theme:${screen.theme}${args}`)
      await page.waitForSelector('img[src^="data:image"]', { timeout: 60_000 })
      await loadBrandFonts(page)
      await pause(page, 1800)
      const shot = await page.screenshot({ type: 'png' })
      await page.close()
      const phonePage = await browser.newPage({ viewport: { width: 1000, height: 1800 } })
      await phonePage.setContent(`<body style="margin:0;background:transparent;display:grid;place-items:center;height:1800px">
        <div style="transform:rotate(-3.5deg);padding:22px;border-radius:92px;background:linear-gradient(145deg,#2b2e34,#0c0d10);
          box-shadow:0 40px 80px rgba(0,0,0,.55), inset 0 0 0 3px #3a3d44">
          <img src="data:image/png;base64,${shot.toString('base64')}" style="display:block;width:780px;height:1520px;border-radius:72px;filter:brightness(1.04)">
        </div></body>`)
      const file = path.join(dir, `phone-${who}.png`)
      await phonePage.screenshot({ path: file, omitBackground: true })
      await phonePage.close()
      phones[who] = { file, qr: locateQr(file) }
    }
    await context.close()
    return { bg, phones }
  } finally {
    await browser.close()
  }
}

async function buildFakeCamera(dir) {
  const { bg, phones } = await buildScene(dir)
  // Sin persona delante: el salón, con el grano de la cámara.
  const empty = path.join(dir, 'camera-empty.y4m')
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-loop', '1', '-framerate', '15', '-i', bg,
    '-vf', 'noise=alls=7:allf=t+u,format=yuv420p', '-t', '6', empty,
  ])
  const made = new Map()
  return (who, qrAt) => {
    if (who === 'empty') return empty
    const seconds = qrAt.toFixed(1)
    const key = `${who}@${seconds}`
    if (!made.has(key)) {
      const { file: phone, qr } = phones[who]
      // Teléfono cerca de la cámara, como se muestra en la puerta: el QR
      // ocupa ~44 % del cuadro y el resto del teléfono sale de cuadro.
      const scale = (CAM * 0.44) / qr.size
      const pw = Math.round(qr.width * scale)
      const cx = (CAM / 2 - qr.x * scale).toFixed(1)
      const cy = (CAM / 2 - qr.y * scale).toFixed(1)
      const a = seconds
      // Entra desde abajo en 1,4 s (ease-out), como quien acerca el teléfono, y
      // queda con el pulso de una mano.
      const x = `${cx}+7*sin(2*PI*0.31*t)+3*sin(2*PI*0.83*t)`
      const y = `${cy}+5*sin(2*PI*0.43*t+1)+${CAM}*pow(1-min(1,(t-${a})/1.4),3)`
      const out = path.join(dir, `camera-${who}-${seconds.replace('.', '_')}.y4m`)
      execFileSync('ffmpeg', [
        '-y', '-loglevel', 'error',
        '-loop', '1', '-framerate', '15', '-i', bg,
        '-loop', '1', '-framerate', '15', '-i', phone,
        '-filter_complex',
        `[1]scale=${pw}:-1[ph];[0][ph]overlay=x='${x}':y='${y}':enable='gte(t,${a})':eval=frame,noise=alls=7:allf=t+u,format=yuv420p`,
        // Que la toma no termine (y vuelva a empezar) en medio de una parte.
        '-t', String(Math.ceil(qrAt + 45)), out,
      ])
      made.set(key, out)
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
  // El QR entra a cuadro un respiro después de que se va la portada (o la
  // tarjeta del resultado, si viene una detrás de la del capítulo).
  const covered = opening.hold + (opening.then?.hold ?? 0) + (opening.then ? 900 : 0)
  const qrAt = CAMERA_LEAD + covered / 1000 + 0.7 + (part.qrDelay ?? 2.4)
  const { browser, context } = await launch(cameraFor(part.camera, qrAt))
  await context.addInitScript(OVERLAY)
  await context.addInitScript(STATION_SKIN)
  // Los pitidos que toca el puesto, para ponerlos en el video.
  await context.addInitScript(SFX_HOOK)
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
    }, part.screen)
    // Póster: la portada ya asentada, antes de que empiece a irse.
    const coverAt = Math.max(0, (Date.now() - startedAt) / 1000 - 0.5)
    // La primera tarjeta de resultado reemplaza a la portada del capítulo.
    if (opening.then) await cover(page, opening.then.html, opening.then.hold)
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
    const capture = await stop()
    return { capture, coverAt, sfx: await takeSfx(page) }
  } finally {
    // Siempre cerrar: un Chromium vivo deja tomados los archivos de la cámara.
    await browser.close()
  }
}

async function record(name, chapter, index, cameraFor) {
  const parts = chapter.parts ?? [{ camera: chapter.camera, zoneScope: chapter.zoneScope, run: chapter.run, qrDelay: chapter.qrDelay }]
  const captures = []
  const sfx = []
  let posterAt = 0
  // Entre partes: la tarjeta del resultado que sigue, o de qué puerta a cuál se pasa.
  const between = (from, to) =>
    to.outcome ? stateCover(chapter, to) : zoneCover(chapter, from.zoneScope ?? WARMUP, to)
  for (const [i, part] of parts.entries()) {
    const next = parts[i + 1]
    const opening = i === 0
      ? {
          html: chapterCover(chapter, index),
          hold: chapter.credential ? HOLD.credentialCover : HOLD.cover,
          then: part.outcome ? { html: stateCover(chapter, part), hold: HOLD.state } : null,
        }
      : { html: between(parts[i - 1], part), hold: part.outcome ? HOLD.state : HOLD.zoneIn, continued: true }
    const closing = next
      ? { html: between(part, next), hold: next.outcome ? 900 : HOLD.zoneOut }
      : chapter.legend
        ? { html: legendCover(chapter), hold: HOLD.legend }
        : chapter.checklist
          ? { html: checklistCover(), hold: HOLD.checklist }
        : { html: ruleCover(chapter), hold: HOLD.rule }
    const { capture, coverAt, sfx: notes } = await recordPart(name, chapter, part, cameraFor, opening, closing)
    if (i === 0) posterAt = coverAt
    captures.push(capture)
    sfx.push(notes)
  }
  const capture = joinCaptures(captures)
  // Se arma fuera del repo y se copia al final: el repo vive en OneDrive, que
  // a veces tiene tomado el archivo viejo y cortaba la grabación a la mitad.
  const staging = mkdtempSync(path.join(tmpdir(), `station-tutorial-${name}-`))
  const webm = path.join(staging, `${name}.webm`)
  const mp4 = path.join(staging, `${name}.mp4`)
  // crf 36 en dos pasadas: el texto se ve igual que antes y las transiciones
  // no inflan el archivo.
  encode(capture, webm, SIZE, { crf: 36 })
  // El mismo capítulo en H.264: el iPhone no reproduce WebM.
  encode(capture, mp4, SIZE, { codec: 'h264' })
  // Los pitidos del puesto, en el mismo instante en que sonaron.
  const notes = placeSfx(captures, sfx)
  const wav = path.join(tmpdir(), `station-tutorial-${name}.wav`)
  renderSfx(notes, captureSeconds(capture), wav)
  muxAudio(mp4, wav)
  muxAudio(webm, wav)
  rmSync(wav, { force: true })
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error', '-ss', posterAt.toFixed(2), '-i', webm,
    '-frames:v', '1', '-q:v', '3', path.join(staging, `${name}.jpg`),
  ])
  for (const ext of ['mp4', 'webm', 'jpg']) await placeFile(path.join(staging, `${name}.${ext}`), path.join(OUT_DIR, `${name}.${ext}`))
  const kb = Math.round(statSync(path.join(OUT_DIR, `${name}.webm`)).size / 1024)
  rmSync(staging, { recursive: true, force: true })
  console.log(`✓ ${name}: public/tutorials/seguridad/${name}.webm (${capture.frames.length} cuadros, ${kb} KB, ${notes.length} notas)`)
}

/** Copia al repo; si OneDrive tiene tomado el archivo, espera y reintenta. */
async function placeFile(from, to) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      copyFileSync(from, to)
      return
    } catch (error) {
      if (attempt >= 8) throw error
      console.warn(`  ${path.basename(to)} ocupado (${error.code}); reintento ${attempt}…`)
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt))
    }
  }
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
