#!/usr/bin/env node
/**
 * Variantes AVIF/WebP de las texturas de ambiente (seda argentina, knurling,
 * manga de barra, mapa, bandera, magnesio) y de la foto editorial del peso
 * muerto. Parte de los masters `*-master.jpg` de src/assets/atmosphere/ y no
 * recompone nada: solo reduce peso y formato (ver docs/design/).
 *
 * Uso: node scripts/generate-atmosphere-images.mjs
 */
import sharp from 'sharp'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DIR = join(__dirname, '..', 'src', 'assets', 'atmosphere')

const SOURCES = [
  { name: 'silk', widths: [960, 1600] },
  { name: 'knurl', widths: [960, 1600] },
  { name: 'sleeve', widths: [720, 1280] },
  { name: 'map', widths: [720, 1280] },
  { name: 'flag', widths: [960, 1600] },
  { name: 'chalk', widths: [960, 1600] },
  { name: 'deadlift', widths: [800, 1440] },
]

async function run() {
  for (const { name, widths } of SOURCES) {
    const source = join(DIR, `${name}-master.jpg`)
    if (!existsSync(source)) {
      console.error(`✗ Falta el master: ${source}`)
      process.exitCode = 1
      continue
    }
    for (const width of widths) {
      const base = sharp(source).resize({ width, withoutEnlargement: true })
      await base.clone().avif({ quality: 50 }).toFile(join(DIR, `${name}-${width}.avif`))
      await base.clone().webp({ quality: 72 }).toFile(join(DIR, `${name}-${width}.webp`))
      console.log(`✓ ${name} ${width}w`)
    }
  }
}

run().catch((err) => {
  console.error('Error generando variantes:', err)
  process.exitCode = 1
})
