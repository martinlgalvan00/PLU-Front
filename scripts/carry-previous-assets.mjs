#!/usr/bin/env node
/**
 * Assets de los deploys anteriores, disponibles un tiempo más.
 *
 * Cada deploy a main reemplaza `/assets/*` entero: un teléfono con la app
 * abierta desde antes pide chunks (`/assets/X-hash.js`, imágenes) que el
 * deploy nuevo ya no tiene → 404, "Failed to fetch dynamically imported
 * module" y una recarga forzada (staleChunkReload.js). En la puerta de un
 * torneo cada deploy obligaba a recargar los teléfonos.
 *
 * Corre después de `vite build` (y después de que el service worker armó su
 * precache, así que nada de esto entra en él):
 *
 * 1. Publica `dist/assets-manifest.json`: los archivos de este build y los
 *    que se siguen sirviendo de deploys anteriores, con cuándo se retiraron.
 * 2. Solo en el build de producción de Vercel: baja el manifest del deploy
 *    que está en producción, copia a `dist/assets/` los archivos que este
 *    build ya no genera y los vuelve a publicar en el manifest. Así se
 *    encadena: cada deploy hereda lo que el anterior todavía conservaba.
 *
 * Topes: un archivo retirado se conserva hasta MAX_GENERATIONS deploys o
 * MAX_AGE_MS, lo que pase primero. Nunca pisa un archivo del build nuevo.
 *
 * Nunca rompe el build: sin red, sin manifest (el primer deploy con esto) o
 * con un archivo que no baja, sigue con lo que tiene.
 */
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const MANIFEST_NAME = 'assets-manifest.json'
export const MAX_GENERATIONS = 10
export const MAX_AGE_MS = 24 * 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 15_000
const CONCURRENCY = 6
// Nombre plano generado por Vite: sin barras ni `..` (no se escribe fuera de dist/assets).
const SAFE_NAME = /^[\w][\w.-]*$/

export function isSafeAssetName(name) {
  return typeof name === 'string' && name.length <= 200 && SAFE_NAME.test(name) && !name.includes('..')
}

/**
 * Qué conservar del deploy anterior y cómo queda el manifest nuevo.
 *
 * @param {{ previous: any, currentFiles: string[], build: string, now: number }} input
 * @returns {{ manifest: object, carry: string[] }}
 */
export function planCarryOver({ previous, currentFiles, build, now }) {
  const current = new Set(currentFiles)
  const valid =
    previous &&
    Number.isInteger(previous.generation) &&
    Array.isArray(previous.files) &&
    previous.retired &&
    typeof previous.retired === 'object'
  const generation = valid ? previous.generation + 1 : 1
  const retired = {}

  if (valid) {
    const keep = (name, entry) => {
      if (!isSafeAssetName(name) || current.has(name)) return
      if (!Number.isInteger(entry?.generation) || !Number.isFinite(entry?.at)) return
      if (generation - entry.generation > MAX_GENERATIONS) return
      if (now - entry.at > MAX_AGE_MS) return
      retired[name] = { generation: entry.generation, at: entry.at }
    }
    // Lo que el deploy en producción todavía conservaba de antes.
    for (const [name, entry] of Object.entries(previous.retired)) keep(name, entry)
    // Lo que el deploy en producción generó y este build ya no: se retira ahora.
    for (const name of previous.files) keep(name, { generation, at: now })
  }

  return {
    manifest: {
      build,
      generation,
      builtAt: now,
      files: [...current].sort(),
      retired,
    },
    carry: Object.keys(retired).sort(),
  }
}

async function fetchWithTimeout(url) {
  return fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: 'follow' })
}

async function fetchPreviousManifest(origin) {
  try {
    const response = await fetchWithTimeout(`${origin}/${MANIFEST_NAME}?t=${Date.now()}`)
    if (!response.ok) return null
    if (!String(response.headers.get('content-type') || '').includes('json')) return null
    return await response.json()
  } catch {
    return null
  }
}

async function downloadAsset(origin, name, assetsDir) {
  try {
    const response = await fetchWithTimeout(`${origin}/assets/${encodeURIComponent(name)}`)
    if (!response.ok) return false
    // El fallback SPA nunca debería responder un asset, pero un HTML guardado
    // como chunk rompe peor que un 404.
    if (String(response.headers.get('content-type') || '').includes('text/html')) return false
    writeFileSync(path.join(assetsDir, name), Buffer.from(await response.arrayBuffer()))
    return true
  } catch {
    return false
  }
}

/** Origen del que heredar: solo el build de producción de Vercel. */
export function previousOrigin(env = process.env) {
  if (env.VERCEL_ENV !== 'production') return null
  const host = String(env.VERCEL_PROJECT_PRODUCTION_URL || '').trim()
  if (!host || !/^[\w.-]+$/.test(host)) return null
  return `https://${host}`
}

export async function carryPreviousAssets({
  distDir = path.resolve('dist'),
  env = process.env,
  now = Date.now(),
  log = console.log,
} = {}) {
  const assetsDir = path.join(distDir, 'assets')
  if (!existsSync(assetsDir)) throw new Error(`No existe ${assetsDir}: correr después de vite build`)
  const currentFiles = readdirSync(assetsDir).filter(isSafeAssetName)
  const build = String(env.VERCEL_GIT_COMMIT_SHA || `local-${now}`)

  const origin = previousOrigin(env)
  const previous = origin ? await fetchPreviousManifest(origin) : null
  if (origin && !previous) log(`[assets] sin manifest en ${origin}: no se hereda nada`)

  const { manifest, carry } = planCarryOver({ previous, currentFiles, build, now })

  const failed = new Set()
  const queue = [...carry]
  async function worker() {
    while (queue.length) {
      const name = queue.shift()
      if (!(await downloadAsset(origin, name, assetsDir))) failed.add(name)
    }
  }
  if (origin && carry.length) await Promise.all(Array.from({ length: CONCURRENCY }, worker))
  for (const name of failed) delete manifest.retired[name]

  writeFileSync(path.join(distDir, MANIFEST_NAME), JSON.stringify(manifest))
  log(
    `[assets] generación ${manifest.generation}: ${currentFiles.length} propios, ` +
      `${carry.length - failed.size} heredados${failed.size ? `, ${failed.size} no bajaron` : ''}`,
  )
  return manifest
}

const invokedDirectly =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
if (invokedDirectly) {
  carryPreviousAssets().catch((error) => {
    // Sin dist/assets el build ya falló antes: esto sí corta.
    console.error(`[assets] ${error?.message ?? error}`)
    process.exit(1)
  })
}
