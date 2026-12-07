#!/usr/bin/env node
/**
 * Hornea el viraje del hero de la portada en la foto (dark y light).
 *
 * Antes el monocromo y el tinte se calculaban en cada frame en el navegador:
 * `filter: grayscale() contrast() brightness()` sobre una imagen a pantalla
 * completa más una capa con `mix-blend-mode`. Medido en Chromium sin GPU, esa
 * composición llevaba la entrada del hero a ~44ms por frame y hacía que
 * `observeRuntimeMotionTier` bajara el equipo a tier `low` (sin motion en toda
 * la sesión). Horneado, el hero es una foto común debajo de los scrims.
 *
 * La receta se renderiza en Chromium (Playwright) con el mismo CSS que usaba
 * el hero, así el resultado coincide con lo que se veía en pantalla, y se
 * codifica con sharp en AVIF/WebP a 640/1280/2048.
 *
 * Los colores salen de src/styles/tokens/palette.css: si cambia la paleta,
 * volver a correr el script.
 *
 * Uso: node scripts/generate-hero-statement-images.mjs
 */
import { chromium } from 'playwright'
import sharp from 'sharp'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const ASSETS_DIR = join(ROOT, 'src', 'assets')
const MASTER = join(ASSETS_DIR, 'DSC00346-display.jpg')
const WIDTHS = [640, 1280, 2048]

function readPalette() {
  const css = readFileSync(join(ROOT, 'src', 'styles', 'tokens', 'palette.css'), 'utf8')
  const tokens = {}
  for (const [, name, value] of css.matchAll(/--(plu-[a-z0-9-]+):\s*(#[0-9a-f]{3,8})\s*;/gi)) {
    tokens[name] ??= value
  }
  return (name) => {
    if (!tokens[name]) throw new Error(`Falta el token --${name} en palette.css`)
    return tokens[name]
  }
}

/** Misma receta que tenía `.hero--statement` en home.css (dic 2026). */
function treatments(token) {
  return {
    dark: {
      filter: 'grayscale(1) contrast(1.16) brightness(0.74)',
      tint: `linear-gradient(120deg, ${token('plu-midnight')} 0%, ${token('plu-atlantic')} 52%, ${token('plu-national-blue')} 100%)`,
      blend: 'color',
      opacity: 0.62,
    },
    light: {
      filter: 'grayscale(1) contrast(1.04) brightness(1.06)',
      tint: `linear-gradient(120deg, ${token('plu-glacier')}, ${token('plu-blue-100')})`,
      blend: 'multiply',
      opacity: 0.55,
    },
  }
}

async function run() {
  const { width, height } = await sharp(MASTER).metadata()
  const token = readPalette()
  const workDir = mkdtempSync(join(tmpdir(), 'plu-hero-'))
  const browser = await chromium.launch()

  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })

    for (const [theme, recipe] of Object.entries(treatments(token))) {
      const html = join(workDir, `${theme}.html`)
      writeFileSync(
        html,
        `<!doctype html><html><head><style>
          html, body { margin: 0; background: #000; }
          .frame { height: ${height}px; isolation: isolate; overflow: hidden; position: relative; width: ${width}px; }
          img { display: block; filter: ${recipe.filter}; height: 100%; width: 100%; }
          .frame::after {
            background: ${recipe.tint};
            content: '';
            inset: 0;
            mix-blend-mode: ${recipe.blend};
            opacity: ${recipe.opacity};
            position: absolute;
          }
        </style></head><body><div class="frame"><img src="${pathToFileURL(MASTER).href}" alt=""></div></body></html>`,
      )
      await page.goto(pathToFileURL(html).href)
      await page.waitForFunction(() => document.querySelector('img')?.complete)
      const png = await page.locator('.frame').screenshot({ type: 'png' })

      for (const target of WIDTHS) {
        const suffix = target === Math.max(...WIDTHS) ? '' : `-${target}`
        const base = sharp(png).resize({ width: target, withoutEnlargement: true })
        const name = `hero-statement-${theme}${suffix}`
        await base.clone().avif({ quality: 52 }).toFile(join(ASSETS_DIR, `${name}.avif`))
        await base.clone().webp({ quality: 74 }).toFile(join(ASSETS_DIR, `${name}.webp`))
        console.log(`✓ ${name}.avif / .webp`)
      }
    }
  } finally {
    await browser.close()
    rmSync(workDir, { force: true, recursive: true })
  }
}

run().catch((error) => {
  console.error('Error horneando el hero:', error)
  process.exitCode = 1
})
