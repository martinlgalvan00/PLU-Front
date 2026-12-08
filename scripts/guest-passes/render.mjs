/**
 * Arma los PDF de invitados (y la misma hoja en PNG, para WhatsApp) en un
 * Chromium sin ventana, con la página
 * `scripts/guest-passes/page/` servida por Vite (misma config que la app). No
 * toca la base: recibe los pases ya leídos.
 *
 *   node scripts/guest-passes/render.mjs <passes.json> <carpeta>
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')

/**
 * @param {{ appUrl: string, event: object, passes: object[] }} data
 * @param {string} outDir
 * @returns {Promise<{ path: string, holder: string, gateCode: string, dayLabel: string, access: string }[]>}
 */
export async function renderGuestPdfs(data, outDir) {
  const { createServer } = await import('vite')
  const { chromium } = await import('playwright')
  mkdirSync(outDir, { recursive: true })
  const server = await createServer({
    configFile: join(ROOT, 'vite.config.js'),
    root: ROOT,
    // Sin variables VITE_*: la hoja no necesita nada de la base.
    envDir: join(HERE, 'page'),
    logLevel: 'error',
    server: { port: 5291, strictPort: false, hmr: false },
  })
  await server.listen()
  const origin = server.resolvedUrls.local[0].replace(/\/$/, '')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 1600 } })
    page.on('pageerror', (error) => console.error('  (página)', error.message))
    await page.goto(`${origin}/scripts/guest-passes/page/index.html`, { timeout: 180000 })
    await page.waitForFunction(() => window.guestPdfReady === true, null, { timeout: 120000 })
    const files = await page.evaluate((payload) => window.renderGuestPdfs(payload), data)
    return files.map((file) => {
      if (data.appUrl && !file.qrText.startsWith(data.appUrl)) {
        throw new Error(`El QR de ${file.props.holder} no apunta a ${data.appUrl}.`)
      }
      const path = join(outDir, file.filename)
      writeFileSync(path, Buffer.from(file.base64, 'base64'))
      // La misma hoja en PNG, para quien no abre un PDF en el teléfono.
      const imagePath = path.replace(/\.pdf$/i, '.png')
      writeFileSync(imagePath, Buffer.from(file.imageBase64, 'base64'))
      return {
        path,
        imagePath,
        holder: file.props.holder,
        gateCode: file.props.gateCode,
        dayLabel: file.props.dayLabel,
        access: file.props.accessTitle,
      }
    })
  } finally {
    await browser.close()
    await server.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, outDir] = process.argv.slice(2)
  if (!input || !outDir) {
    console.error('Uso: node scripts/guest-passes/render.mjs <passes.json> <carpeta>')
    process.exit(1)
  }
  const results = await renderGuestPdfs(JSON.parse(readFileSync(input, 'utf8')), resolve(outDir))
  for (const item of results) {
    console.log(`${item.holder} · ${item.access} · ${item.dayLabel} · código ${item.gateCode}\n  ${item.path}\n  ${item.imagePath}`)
  }
}
