/**
 * Benchmark de credenciales firmadas (PT1) — PLU ARG.
 *
 *   node scripts/bench/ticketCredentialBench.mjs [--browser]
 *
 * Mide p50/p95/p99 de: parseo, verificación Ed25519 (WebCrypto y node:crypto),
 * pipeline completo, decodificación del QR (jsQR sobre la imagen renderizada) y
 * tamaño del QR legacy contra PT1. Con --browser repite la verificación en
 * Chromium headless (Playwright), sin y con la CPU frenada 4x (aproximación
 * de un teléfono de gama media; no reemplaza medir en el dispositivo real).
 *
 * Usa claves efímeras y datos ficticios. No toca la red ni la base.
 */
import { generateKeyPairSync, randomUUID, sign as nodeSign, verify as nodeVerify } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import QRCode from 'qrcode'
import jsQR from 'jsqr'
import {
  encodeTicketCredential,
  parseTicketCredential,
  serializeTicketClaims,
  ticketSigningInput,
} from '../../shared/ticketCredential.js'
import {
  createVerificationKeyRegistry,
  verifyTicketCredential,
} from '../../shared/ticketCredentialVerifier.js'

const ITERATIONS = Number(process.env.BENCH_ITERATIONS ?? 5000)
const ENV = { issuer: 'plu-arg', environment: 'bench' }

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b)
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]
  return { n: sorted.length, p50: at(50), p95: at(95), p99: at(99), max: sorted.at(-1) }
}

function fmt(row) {
  return `p50 ${row.p50.toFixed(3)} ms · p95 ${row.p95.toFixed(3)} ms · p99 ${row.p99.toFixed(3)} ms · max ${row.max.toFixed(3)} ms (n=${row.n})`
}

async function measure(label, fn, iterations = ITERATIONS) {
  for (let i = 0; i < Math.min(200, iterations); i += 1) await fn(i) // calentamiento
  const samples = []
  for (let i = 0; i < iterations; i += 1) {
    const start = performance.now()
    await fn(i)
    samples.push(performance.now() - start)
  }
  const row = stats(samples)
  console.log(`${label.padEnd(44)} ${fmt(row)}`)
  return row
}

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const entry = {
  kid: 't2612',
  alg: 'Ed25519',
  status: 'active',
  ...ENV,
  jwk: publicKey.export({ format: 'jwk' }),
}
const registry = createVerificationKeyRegistry([entry], ENV)
const eventId = randomUUID()
const now = Math.floor(Date.now() / 1000)
const credentials = Array.from({ length: 64 }, () => {
  const body = serializeTicketClaims({
    kid: 't2612',
    ticketId: randomUUID(),
    eventId,
    generation: 0,
    notBefore: now - 86400,
    expiresAt: now + 40 * 86400,
  })
  return encodeTicketCredential(body, new Uint8Array(nodeSign(null, Buffer.from(ticketSigningInput(body)), privateKey)))
})

console.log(`\n# Node ${process.version} — ${ITERATIONS} iteraciones\n`)
console.log(`Largo del texto PT1: ${credentials[0].length} caracteres\n`)

await measure('emisión (serializar + firmar node:crypto)', (i) => {
  const body = serializeTicketClaims({
    kid: 't2612', ticketId: randomUUID(), eventId, generation: i % 3, notBefore: now, expiresAt: now + 1000,
  })
  nodeSign(null, Buffer.from(ticketSigningInput(body)), privateKey)
})
await measure('deserialización (parseTicketCredential)', (i) => parseTicketCredential(credentials[i % 64]))
const parsed = credentials.map((text) => parseTicketCredential(text))
await measure('verificación node:crypto (KeyObject)', (i) =>
  nodeVerify(null, Buffer.from(ticketSigningInput(parsed[i % 64].body)), publicKey, parsed[i % 64].signature),
)
const { key } = registry.select('t2612')
const cryptoKey = await registry.importKey(key)
await measure('verificación WebCrypto (CryptoKey cacheada)', (i) =>
  crypto.subtle.verify('Ed25519', cryptoKey, parsed[i % 64].signature, ticketSigningInput(parsed[i % 64].body)),
)
await measure('pipeline completo verifyTicketCredential', (i) =>
  verifyTicketCredential(credentials[i % 64], { registry, expectedEventId: eventId }),
)

// --- QR: tamaño y decodificación ------------------------------------------
const legacyUrl = `https://plu-arg.com/?credencial=${randomUUID()}&evento=pitbull-classic-2026&tipo=ticket`
const versions = {}
for (const [label, text] of [['legacy (URL)', legacyUrl], ['PT1', credentials[0]]]) {
  for (const level of ['M', 'H']) {
    const qr = QRCode.create(text, { errorCorrectionLevel: level })
    versions[`${label} ${level}`] = { version: qr.version, modules: qr.modules.size, chars: text.length }
  }
}
console.log('\nQR (versión / módulos por lado):')
for (const [label, info] of Object.entries(versions)) {
  console.log(`  ${label.padEnd(18)} v${info.version} · ${info.modules}×${info.modules} · ${info.chars} caracteres`)
}

function rasterize(text, scale = 4) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'H' })
  const size = qr.modules.size
  const quiet = 4
  const side = (size + quiet * 2) * scale
  const data = new Uint8ClampedArray(side * side * 4).fill(255)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!qr.modules.get(y, x)) continue
      for (let dy = 0; dy < scale; dy += 1) {
        for (let dx = 0; dx < scale; dx += 1) {
          const offset = (((y + quiet) * scale + dy) * side + (x + quiet) * scale + dx) * 4
          data[offset] = 0
          data[offset + 1] = 0
          data[offset + 2] = 0
        }
      }
    }
  }
  return { data, side }
}

console.log('')
for (const [label, text] of [['legacy (URL)', legacyUrl], ['PT1', credentials[0]]]) {
  const image = rasterize(text)
  const decoded = jsQR(image.data, image.side, image.side)
  if (decoded?.data !== text) throw new Error(`jsQR no decodificó ${label}`)
  await measure(`decodificación QR jsQR ${label} (${image.side}px)`, () => jsQR(image.data, image.side, image.side), 300)
}


// --- Navegador -----------------------------------------------------------
if (process.argv.includes('--browser')) {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch()
  const page = await browser.newPage()
  // WebCrypto exige contexto seguro: una página https servida por Playwright.
  await page.route('https://bench.plu.local/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>bench</title>' }),
  )
  await page.goto('https://bench.plu.local/')
  const jwk = entry.jwk
  const payloads = parsed.slice(0, 64).map(({ body, signature }) => ({
    input: Array.from(ticketSigningInput(body)),
    signature: Array.from(signature),
  }))
  for (const throttle of [1, 4]) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle })
    const result = await page.evaluate(async ({ jwk, payloads, iterations }) => {
      const t0 = performance.now()
      const key = await crypto.subtle.importKey('jwk', { ...jwk, ext: true }, { name: 'Ed25519' }, false, ['verify'])
      const importMs = performance.now() - t0
      const prepared = payloads.map((p) => ({ input: new Uint8Array(p.input), signature: new Uint8Array(p.signature) }))
      const samples = []
      for (let i = 0; i < iterations; i += 1) {
        const { input, signature } = prepared[i % prepared.length]
        const start = performance.now()
        const ok = await crypto.subtle.verify('Ed25519', key, signature, input)
        samples.push(performance.now() - start)
        if (!ok) throw new Error('firma inválida en el navegador')
      }
      return { importMs, samples, ua: navigator.userAgent }
    }, { jwk, payloads, iterations: 2000 })
    console.log(`\n# Chromium headless, CPU x${throttle} — ${result.ua.match(/Chrome\/[\d.]+/)?.[0]}`)
    console.log(`importKey (una vez): ${result.importMs.toFixed(3)} ms`)
    console.log(`${'verificación WebCrypto Ed25519'.padEnd(44)} ${fmt(stats(result.samples))}`)
  }
  await browser.close()
}
