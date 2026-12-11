// Sincroniza el texto del video con el copy de la web (fuente única).
//
// Cada elemento con `data-copy="<ruta>"` en compositions/*.html recibe el valor
// de esa ruta dentro de NATIONAL_CHAMPIONSHIP (src/lib/content/<lang>.js).
// `{year}` se completa con el año de la edición vigente
// (src/data/nationalChampionship.js). El HTML queda estático y editable: no hay
// lecturas en tiempo de render.
//
// Uso: node scripts/sync-copy.mjs [es|en] [--check]
//   --check  no escribe; sale con código 1 si algún texto quedó desactualizado.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const project = resolve(here, '..')
const repo = resolve(project, '..', '..', '..') // vertical/ está un nivel más adentro
const args = process.argv.slice(2)
const lang = args.find((a) => !a.startsWith('--')) ?? 'es'
const checkOnly = args.includes('--check')

const content = await import(pathToFileURL(join(repo, 'src/lib/content', `${lang}.js`)).href)
const { NATIONAL_CHAMPIONSHIP_EDITIONS } = await import(
  pathToFileURL(join(repo, 'src/data/nationalChampionship.js')).href
)
const copy = content.NATIONAL_CHAMPIONSHIP
if (!copy?.primeTime) throw new Error(`NATIONAL_CHAMPIONSHIP.primeTime no está en ${lang}.js`)
const edition = NATIONAL_CHAMPIONSHIP_EDITIONS[0]

function lookup(path) {
  const value = path.split('.').reduce((node, key) => (node == null ? undefined : node[key]), copy)
  if (typeof value !== 'string') throw new Error(`data-copy="${path}" no es un texto en ${lang}.js`)
  return value.replace(/\{year\}/g, String(edition?.year ?? ''))
}

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Solo elementos hoja: <tag ... data-copy="ruta" ...>texto</tag>
const pattern = /(<([a-z0-9]+)\b[^>]*\sdata-copy="([^"]+)"[^>]*>)([^<]*)(<\/\2>)/g
const dir = join(project, 'compositions')
let stale = 0
let total = 0
for (const file of readdirSync(dir).filter((f) => f.endsWith('.html'))) {
  const path = join(dir, file)
  const before = readFileSync(path, 'utf8')
  const after = before.replace(pattern, (_, open, _tag, key, text, close) => {
    total += 1
    const next = escape(lookup(key))
    if (next !== text) {
      stale += 1
      console.log(`${file}: ${key}\n  - ${text}\n  + ${next}`)
    }
    return open + next + close
  })
  if (!checkOnly && after !== before) writeFileSync(path, after)
}
console.log(`${total} textos revisados, ${stale} ${checkOnly ? 'desactualizados' : 'actualizados'} (${lang}).`)
if (checkOnly && stale) process.exit(1)
