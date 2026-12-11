#!/usr/bin/env node
/**
 * Video en loop de la bandera argentina para la portada del Campeonato Nacional.
 *
 * Renderiza `scene.html` (three.js, bandera oficial en dominio público) cuadro
 * por cuadro, sin reloj de por medio: cada cuadro es `renderAt(i / FPS)`, así
 * que el resultado no depende de la velocidad de la máquina y el último cuadro
 * empalma con el primero. Exporta, por composición:
 *
 *   src/assets/atmosphere/national-flag-{landscape,portrait}.mp4   (H.264)
 *   src/assets/atmosphere/national-flag-{landscape,portrait}.webm  (VP9)
 *   src/assets/atmosphere/national-flag-{landscape,portrait}.{avif,webp} (quieto)
 *
 * Requiere ffmpeg en el PATH (libx264 y libvpx-vp9).
 * Uso: node scripts/national-flag/render-national-flag.mjs [--only=landscape] [--poster-only]
 *
 * `--poster-only` regenera solo los cuadros quietos (.avif/.webp), que son el
 * fallback de NationalFlag y deben coincidir con la composición de
 * src/components/ui/nationalFlagScene.js. No toca los videos ni requiere ffmpeg.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { createServer } from 'vite'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = join(ROOT, 'src', 'assets', 'atmosphere')
const FPS = 30

const LAYOUTS = {
  // Escritorio y tablet apaisada: 16:9, la bandera a la derecha.
  landscape: { width: 1920, height: 1080 },
  // Teléfono y tablet vertical: 9:16, la bandera arriba.
  portrait: { width: 720, height: 1280 },
}

// El cuadro quieto (reducir movimiento, ahorro de datos y póster del video).
const POSTER_SECOND = 2.7

function ffmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    child.on('error', reject)
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg salió con ${code}`))))
  })
}

async function renderFrames(baseUrl, layout, size, dir, posterOnly) {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1 })
    const query = new URLSearchParams({ w: size.width, h: size.height, layout, ss: 2 })
    // La primera carga prepara las dependencias de Vite: con la máquina
    // ocupada pasa de los 30 s por defecto.
    await page.goto(`${baseUrl}scripts/national-flag/scene.html?${query}`, { timeout: 120_000 })
    await page.waitForFunction(() => window.flagReady, null, { timeout: 60_000 })
    await page.evaluate(() => window.flagReady)
    const loop = await page.evaluate(() => window.flagLoop)
    const total = posterOnly ? 0 : Math.round(loop * FPS)
    const canvas = page.locator('canvas')

    for (let i = 0; i < total; i += 1) {
      await page.evaluate((seconds) => window.renderAt(seconds), i / FPS)
      writeFileSync(join(dir, `f${String(i).padStart(4, '0')}.png`), await canvas.screenshot())
    }
    await page.evaluate((seconds) => window.renderAt(seconds), POSTER_SECOND)
    writeFileSync(join(dir, 'poster.png'), await canvas.screenshot())
    return total
  } finally {
    await browser.close()
  }
}

async function encode(layout, dir, posterOnly) {
  const input = ['-framerate', String(FPS), '-i', join(dir, 'f%04d.png')]
  const base = join(OUT, `national-flag-${layout}`)
  if (!posterOnly) await encodeVideo(input, base)
  const poster = readFileSync(join(dir, 'poster.png'))
  await sharp(poster).avif({ quality: 55 }).toFile(`${base}.avif`)
  await sharp(poster).webp({ quality: 78 }).toFile(`${base}.webp`)
  for (const ext of posterOnly ? ['avif', 'webp'] : ['mp4', 'webm', 'avif', 'webp']) {
    const file = `${base}.${ext}`
    const kb = Math.round(statSync(file).size / 1024)
    console.log(`  ${relative(ROOT, file)}  ${kb} KB`)
  }
}

async function encodeVideo(input, base) {
  await ffmpeg([
    ...input,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '23', '-tune', 'film',
    '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an',
    `${base}.mp4`,
  ])
  await ffmpeg([
    ...input,
    '-c:v', 'libvpx-vp9', '-crf', '34', '-b:v', '0', '-row-mt', '1',
    '-deadline', 'good', '-cpu-used', '2', '-pix_fmt', 'yuv420p', '-an',
    `${base}.webm`,
  ])
}

async function main() {
  const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7).split(',')
  const posterOnly = process.argv.includes('--poster-only')
  const layouts = Object.keys(LAYOUTS).filter((name) => !only || only.includes(name))
  const server = await createServer({
    root: ROOT,
    configFile: false,
    logLevel: 'error',
    server: { port: 5199, strictPort: false },
    // La escena solo importa three: sin escanear la app entera.
    optimizeDeps: { noDiscovery: true },
  })
  await server.listen()
  const baseUrl = server.resolvedUrls.local[0]
  try {
    for (const layout of layouts) {
      const dir = mkdtempSync(join(tmpdir(), `national-flag-${layout}-`))
      try {
        const frames = await renderFrames(baseUrl, layout, LAYOUTS[layout], dir, posterOnly)
        console.log(`✓ ${layout}: ${frames} cuadros`)
        await encode(layout, dir, posterOnly)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  } finally {
    await server.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
