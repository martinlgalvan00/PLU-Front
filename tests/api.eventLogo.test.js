import { describe, expect, it } from 'vitest'
import { createApp } from '../server/app.js'
import { eventInitials, resolveEventLogo } from '../src/lib/eventMark.js'
import { prepareEventLogoFile, validateEventLogoFile } from '../src/services/eventAdminService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

const mutationHeaders = {
  Origin: 'http://localhost:5173',
  'Content-Type': 'application/json',
  'X-PLU-Request': 'browser',
}

describe('logo del evento — API', () => {
  it('las dos rutas exigen sesión de staff', async () => {
    const target = listen(createApp())
    try {
      const responses = await Promise.all([
        fetch(`${target.url}/api/events/pitbull-classic-2026/logo/upload-url`, {
          method: 'POST',
          headers: mutationHeaders,
          body: JSON.stringify({ contentType: 'image/png', size: 1000 }),
        }),
        fetch(`${target.url}/api/events/pitbull-classic-2026/logo`, {
          method: 'PATCH',
          headers: mutationHeaders,
          body: JSON.stringify({ path: null }),
        }),
      ])
      expect(responses.map((response) => response.status)).toEqual([401, 401])
    } finally {
      await target.close()
    }
  })
})

describe('logo del evento — validación en el cliente', () => {
  it('acepta cualquier imagen para comprimir (incluyendo fotos grandes hasta 50 MB)', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic']) {
      expect(validateEventLogoFile({ type, size: 1024 }).ok).toBe(true)
    }
    expect(validateEventLogoFile({ type: 'image/png', size: 8 * 1024 * 1024 }).ok).toBe(true)
  })

  it('rechaza lo que no es imagen y archivos enormes (> 200 MB)', () => {
    expect(validateEventLogoFile(null).error).toBeTruthy()
    expect(validateEventLogoFile({ type: 'application/pdf', size: 1024 }).error).toBeTruthy()
    expect(validateEventLogoFile({ type: 'image/png', size: 201 * 1024 * 1024 }).error).toMatch(
      /200 MB/,
    )
  })
})

describe('logo del evento — preparación antes de subir', () => {
  const png = () => new File([new Uint8Array(2048)], 'logo.png', { type: 'image/png' })

  it('si un formato no almacenable no se puede convertir en este entorno, avisa antes de subir', async () => {
    await expect(
      prepareEventLogoFile(new File([new Uint8Array(8)], 'logo.gif', { type: 'image/gif' })),
    ).rejects.toThrow(/JPG, PNG o WEBP/)
  })

  it('sin pedir quita de fondo no informa motivo', async () => {
    const prepared = await prepareEventLogoFile(png())
    expect(prepared.backgroundRemoved).toBe(false)
    expect(prepared.backgroundReason).toBeNull()
    expect(prepared.file).toBeInstanceOf(File)
  })

  it('si el entorno no puede rasterizar, sube el original y lo explica', async () => {
    // jsdom no trae createImageBitmap: es el mismo camino que un navegador sin soporte.
    const original = png()
    const prepared = await prepareEventLogoFile(original, { removeBackground: true })
    expect(prepared.backgroundRemoved).toBe(false)
    expect(prepared.backgroundReason).toBe('unsupported')
    expect(prepared.file).toBe(original)
  })
})

describe('marca del evento', () => {
  it('el logo subido manda sobre el asset de la marca', () => {
    expect(
      resolveEventLogo({ slug: 'pitbull-classic', title: 'Pitbull', logoUrl: 'https://cdn.test/x.webp' }),
    ).toBe('https://cdn.test/x.webp')
  })

  it('sin logo propio, Pitbull usa su asset y el resto cae a monograma', () => {
    expect(resolveEventLogo({ slug: 'pitbull-classic-2026', title: 'Pitbull Classic' })).toBeTruthy()
    expect(resolveEventLogo({ slug: 'copa-norte', title: 'Copa Norte' })).toBeNull()
  })

  it('arma las iniciales sin años ni conectores', () => {
    expect(eventInitials('Copa Norte')).toBe('CN')
    expect(eventInitials('Copa del Norte 2026')).toBe('CN')
    expect(eventInitials('Open')).toBe('OP')
    expect(eventInitials('')).toBe('·')
  })
})
