#!/usr/bin/env node
/**
 * Congelamiento de deploys durante eventos.
 *
 * Cada merge a main es un deploy a producción, y cada deploy obliga a los
 * teléfonos de la puerta a cambiar de versión en pleno torneo. Este check
 * (workflow deploy-freeze.yml, en cada PR a main) falla si ahora cae dentro
 * de una ventana declarada en ops/deploy-freeze.json, salvo que el PR tenga
 * la etiqueta `urgente`.
 *
 * Las horas son de Argentina (UTC-3, sin horario de verano): "AAAA-MM-DDTHH:mm".
 * `from` incluido, `to` excluido. Un archivo mal formado también falla: un
 * congelamiento que no se puede leer no puede dejar pasar un deploy.
 *
 * Uso: node scripts/check-deploy-freeze.mjs [archivo]
 *      PR_LABELS="a,b" (las etiquetas del PR, separadas por coma)
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const OVERRIDE_LABEL = 'urgente'
const ART_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/

/** "2026-12-13T08:00" en hora argentina → Date, o null si no tiene ese formato. */
export function parseArt(value) {
  if (typeof value !== 'string' || !ART_PATTERN.test(value)) return null
  const date = new Date(`${value}:00-03:00`)
  return Number.isNaN(date.getTime()) ? null : date
}

/** Valida el archivo. Devuelve las ventanas como fechas o tira con el motivo. */
export function readWindows(config) {
  if (!config || !Array.isArray(config.windows)) {
    throw new Error('falta la lista "windows"')
  }
  return config.windows.map((window, index) => {
    const from = parseArt(window?.from)
    const to = parseArt(window?.to)
    const reason = typeof window?.reason === 'string' ? window.reason.trim() : ''
    if (!from || !to) throw new Error(`ventana ${index + 1}: from/to deben ser "AAAA-MM-DDTHH:mm"`)
    if (to <= from) throw new Error(`ventana ${index + 1}: "to" tiene que ser posterior a "from"`)
    if (!reason) throw new Error(`ventana ${index + 1}: falta "reason"`)
    return { from, to, reason, label: `${window.from} → ${window.to} (ART)` }
  })
}

/**
 * @param {{ config: unknown, now?: Date, labels?: string[] }} input
 * @returns {{ ok: boolean, message: string }}
 */
export function evaluateFreeze({ config, now = new Date(), labels = [] }) {
  let windows
  try {
    windows = readWindows(config)
  } catch (error) {
    return { ok: false, message: `ops/deploy-freeze.json inválido: ${error.message}` }
  }
  const active = windows.filter((window) => now >= window.from && now < window.to)
  if (!active.length) return { ok: true, message: 'Sin congelamiento de deploys activo.' }
  const detail = active.map((window) => `${window.label}: ${window.reason}`).join('; ')
  const normalized = labels.map((label) => label.trim().toLowerCase())
  if (normalized.includes(OVERRIDE_LABEL)) {
    return { ok: true, message: `Congelamiento activo (${detail}), pero el PR tiene la etiqueta "${OVERRIDE_LABEL}".` }
  }
  return {
    ok: false,
    message:
      `Congelamiento de deploys activo: ${detail}. No mergear a main hasta que termine, ` +
      `o agregar la etiqueta "${OVERRIDE_LABEL}" si el arreglo no puede esperar.`,
  }
}

const invokedDirectly =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
if (invokedDirectly) {
  const file = process.argv[2] || 'ops/deploy-freeze.json'
  let config = null
  try {
    config = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    console.error(`::error title=Congelamiento de deploys::No se pudo leer ${file}: ${error.message}`)
    process.exit(1)
  }
  const labels = String(process.env.PR_LABELS || '')
    .split(',')
    .filter(Boolean)
  const { ok, message } = evaluateFreeze({ config, labels })
  if (ok) {
    console.log(message)
  } else {
    console.error(`::error title=Congelamiento de deploys::${message}`)
    process.exit(1)
  }
}
