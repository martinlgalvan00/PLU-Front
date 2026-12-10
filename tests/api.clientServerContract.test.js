import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createApp } from '../server/app.js'
import { listRoutes } from './helpers/expressRoutes.js'

/**
 * CONTRATO CLIENTE → SERVIDOR.
 *
 * Toda ruta que el frontend llama con un literal (`apiPost('/api/…')`) tiene
 * que existir en Express con ese método. Nace de la auditoría de la puerta del
 * 09/12 (A-02): el panel llamaba a `POST /api/tickets/checkin/by-ticket/:id`
 * desde hacía meses y la ruta nunca existió. Los tests del cliente mockeaban la
 * respuesta y los del servidor no sabían que alguien la esperaba, así que
 * ninguno falló: el ingreso guardado sin señal se perdía en un 404.
 *
 * Es estático a propósito: no levanta el servidor ni hace pedidos, compara lo
 * que el código del cliente escribe contra la tabla de rutas.
 */
const HELPERS = {
  apiGet: 'GET',
  apiGetMeta: 'GET',
  apiPost: 'POST',
  apiPatch: 'PATCH',
  apiPut: 'PUT',
  apiDelete: 'DELETE',
  apiRequest: null,
}
const CALL = new RegExp(`\\b(${Object.keys(HELPERS).join('|')})\\(\\s*(['"\`])(?=/api)`, 'g')

function sourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) sourceFiles(full, out)
    else if (/\.(js|jsx)$/.test(entry.name) && !/\.(stories|test)\.jsx?$/.test(entry.name)) out.push(full)
  }
  return out
}

/**
 * Lee el literal que empieza en `start` (después de la comilla) y devuelve su
 * forma de ruta: cada `${…}` es un parámetro. Recorre a mano porque las
 * interpolaciones traen backticks anidados (`${query ? `?${query}` : ''}`).
 */
function readPathLiteral(source, start, quote) {
  let path = ''
  let index = start
  while (index < source.length) {
    const char = source[index]
    if (char === quote) break
    if (quote === '`' && char === '$' && source[index + 1] === '{') {
      let depth = 1
      index += 2
      while (index < source.length && depth > 0) {
        if (source[index] === '{') depth += 1
        else if (source[index] === '}') depth -= 1
        index += 1
      }
      path += '\u0000'
      continue
    }
    path += char
    index += 1
  }
  return { path, end: index }
}

/** `/api/x/\0\0?y=1` → `['api', 'x', ':param']` (lo pegado a un parámetro es query). */
function toSegments(rawPath) {
  return rawPath
    .split('?')[0]
    .replace(/\/+$/, '')
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      if (!segment.includes('\u0000')) return segment
      const fixed = segment.replace(/\u0000+$/, '')
      // `checkin/${token}` → parámetro; `scan-report${query}` → el literal solo.
      return fixed && !fixed.includes('\u0000') ? fixed : ':param'
    })
}

function methodOf(helper, source, end) {
  if (HELPERS[helper]) return HELPERS[helper]
  // apiRequest: el método viene en las opciones del propio llamado.
  const tail = source.slice(end, end + 400)
  const close = tail.search(/\n\s*\)|\)\s*\n/)
  const options = close === -1 ? tail : tail.slice(0, close + 1)
  return /method:\s*['"`](\w+)['"`]/.exec(options)?.[1]?.toUpperCase() ?? 'GET'
}

function clientCalls() {
  const root = join(process.cwd(), 'src')
  const calls = []
  for (const file of sourceFiles(root)) {
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(CALL)) {
      const start = match.index + match[0].length
      const { path, end } = readPathLiteral(source, start, match[2])
      const line = source.slice(0, match.index).split('\n').length
      calls.push({
        method: methodOf(match[1], source, end),
        segments: toSegments(path),
        where: `${relative(process.cwd(), file).replaceAll('\\', '/')}:${line}`,
      })
    }
  }
  return calls
}

function routeMatches(route, call) {
  if (route.method !== call.method) return false
  const segments = route.path.replace(/\/+$/, '').split('/').filter(Boolean)
  if (segments.length !== call.segments.length) return false
  return segments.every((segment, index) => {
    const wanted = call.segments[index]
    // Un parámetro del servidor acepta cualquier cosa (así rutea Express); un
    // tramo fijo del servidor exige el mismo texto, o un parámetro del cliente.
    return segment.startsWith(':') || wanted === ':param' || segment === wanted
  })
}

describe('contrato cliente → servidor', () => {
  const { routes, unmatched } = listRoutes(createApp())
  const calls = clientCalls()

  it('la tabla de rutas y los llamados del cliente se pudieron leer', () => {
    expect(unmatched).toEqual([])
    expect(routes.length).toBeGreaterThan(100)
    expect(calls.length).toBeGreaterThan(150)
  })

  it('cada ruta que el frontend llama existe en el servidor con ese método', () => {
    const missing = calls
      .filter((call) => !routes.some((route) => routeMatches(route, call)))
      .map((call) => `${call.method} /${call.segments.join('/')}  ← ${call.where}`)
    expect(missing).toEqual([])
  })

  it('el lector de literales entiende interpolaciones anidadas y query strings', () => {
    const sample = "apiGet(`/api/tickets/checkin/scan-report/${slug}${query ? `?${query}` : ''}`)"
    const start = sample.indexOf('`') + 1
    expect(toSegments(readPathLiteral(sample, start, '`').path)).toEqual([
      'api',
      'tickets',
      'checkin',
      'scan-report',
      ':param',
    ])
    expect(toSegments('/api/tickets/checkin/lookup?x=1')).toEqual(['api', 'tickets', 'checkin', 'lookup'])
  })

  it('una ruta inexistente se detecta (la de A-02 antes del arreglo)', () => {
    const withoutByTicket = routes.filter((route) => !route.path.includes('/checkin/by-ticket/'))
    const call = { method: 'POST', segments: ['api', 'tickets', 'checkin', 'by-ticket', ':param'] }
    expect(routes.some((route) => routeMatches(route, call))).toBe(true)
    expect(withoutByTicket.some((route) => routeMatches(route, call))).toBe(false)
  })
})
