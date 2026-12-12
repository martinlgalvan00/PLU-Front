import { describe, expect, it } from 'vitest'
import {
  CHECKIN_SHELL_PRECACHE_IGNORE,
  isCheckinShellAsset,
  navigationServesAppShell,
} from '../src/lib/checkinShellPrecache.js'
import manifest from '../src/data/rulebook/manifest.json'

describe('precache de la puerta', () => {
  it('deja afuera mapas, 3D, Mercado Pago y la captura de credenciales', () => {
    const ignored = CHECKIN_SHELL_PRECACHE_IGNORE.join('\n')
    expect(ignored).toContain('html2canvas')
    expect(ignored).toContain('vendor-mp')
    expect(ignored).toContain('three')
    expect(ignored).toContain('maplibre')
  })

  it('en la instalación solo guarda el arranque, no las pantallas', () => {
    expect(isCheckinShellAsset('index.html')).toBe(true)
    expect(isCheckinShellAsset('assets/index-C2IZ4ZYB.js')).toBe(true)
    expect(isCheckinShellAsset('assets/index-7ND1QZUg.css')).toBe(true)
    expect(isCheckinShellAsset('assets/vendor-react-isj4yLbd.js')).toBe(true)
    expect(isCheckinShellAsset('assets/vendor-lucide-DJHrw5J9.js')).toBe(true)
    expect(isCheckinShellAsset('assets/motion-BvP3BbMA.js')).toBe(true)
    expect(isCheckinShellAsset('assets/fonts/plu.woff2')).toBe(true)
    expect(isCheckinShellAsset('assets/CheckInAppPage-0i3zOyvZ.js')).toBe(false)
    expect(isCheckinShellAsset('assets/HomePage-CdRrrN1s.js')).toBe(false)
    expect(isCheckinShellAsset('assets/three-BlpSkPxq.js')).toBe(false)
    expect(isCheckinShellAsset('assets/maplibre-eeJy0NuH.js')).toBe(false)
  })

  it('los PDF públicos se piden a la red: el worker no los cambia por la app', () => {
    for (const url of Object.values(manifest.documents)) {
      expect(navigationServesAppShell(url)).toBe(false)
    }
    expect(navigationServesAppShell('/docs/reglamento-plu-v26.1-es.pdf')).toBe(false)
    expect(navigationServesAppShell('/tutorials/seguridad/hoja-practica-qr.pdf')).toBe(false)
    expect(navigationServesAppShell('/algo/archivo.PDF?v=2')).toBe(false)
    expect(navigationServesAppShell('/assets/index-C2IZ4ZYB.js')).toBe(false)
    expect(navigationServesAppShell('/api/health')).toBe(false)
  })

  it('las rutas de la app siguen abriendo sin señal', () => {
    for (const route of [
      '/',
      '/mi-cuenta',
      '/evento/pitbull-classic-2026',
      '/seguridad/pitbull',
      '/verificar/ABC123',
      '/recursos?tab=reglamento',
    ]) {
      expect(navigationServesAppShell(route)).toBe(true)
    }
  })

  it('guarda los que dibujan el QR: la copia sin señal los pide sin red', () => {
    expect(isCheckinShellAsset('assets/qr-plain-B1x2Y3z4.js')).toBe(true)
    expect(isCheckinShellAsset('assets/qr-styled-BfVmHu3V.js')).toBe(true)
    expect(isCheckinShellAsset('assets/QrCredentialSection-Cx1.js')).toBe(false)
  })
})
