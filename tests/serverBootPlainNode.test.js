import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

/**
 * Vercel carga `api/index.js` con Node, sin Vite. Vitest transforma los
 * imports de assets y por eso no ve el problema: el 06/12 una cadena
 * tickets.js → doorSpokenCode → credentialQr → brand.js metió un `.png` en
 * el servidor y el deploy entero respondió FUNCTION_INVOCATION_FAILED.
 */
describe('arranque del servidor en Node puro', () => {
  it('api/index.js se importa sin pasar por Vite', () => {
    const script =
      "import('./api/index.js')" +
      ".then(() => { console.log('boot-ok'); process.exit(0) })" +
      '.catch((error) => { console.error(error.code ?? "", error.message); process.exit(1) })'
    const output = execFileSync(process.execPath, ['-e', script], {
      cwd: process.cwd(),
      env: { ...process.env, NODE_ENV: 'production' },
      encoding: 'utf8',
      timeout: 60_000,
    })
    expect(output).toContain('boot-ok')
  }, 70_000)
})
