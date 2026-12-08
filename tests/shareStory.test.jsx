import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

const renderStoryCard = vi.fn(async (data) => new Blob([data.kind], { type: 'image/png' }))
const downloadCard = vi.fn()

vi.mock('../src/services/storyCardService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  renderStoryCard,
}))
const canRenderStoryVideo = vi.fn(() => false)
// Como el real: asíncrono, con progreso y cortando si lo cancelan (un efecto
// que se cancela a sí mismo al reportar progreso no termina nunca).
const renderStoryVideo = vi.fn(async (data, { onProgress, signal } = {}) => {
  for (const ratio of [0.25, 0.5, 1]) {
    await new Promise((resolve) => setTimeout(resolve, 5))
    if (signal?.aborted) throw new DOMException('cancelado', 'AbortError')
    onProgress?.(ratio)
  }
  return { blob: new Blob([`video:${data.kind}`], { type: 'video/mp4' }), extension: 'mp4' }
})

vi.mock('../src/services/storyVideoService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  canRenderStoryVideo,
  renderStoryVideo,
}))
vi.mock('../src/services/eventCardService.js', () => ({
  downloadCard,
  inlineImageAsDataUrl: vi.fn(async () => null),
}))

const { formatStoryDateRange, storyCardFilename } = await import(
  '../src/services/storyCardService.js'
)
const { storyVideoFilename } = await import('../src/services/storyVideoService.js')
const ShareStoryModal = (await import('../src/components/ui/ShareStoryModal.jsx')).default

const designs = [
  {
    id: 'event',
    label: 'Compito en Pitbull Classic',
    caption: 'Fecha, sede y tu categoría.',
    filename: 'evento.png',
    shareText: 'Compito en Pitbull Classic @pluarg',
    data: { kind: 'event', athleteName: 'Juan Pérez', event: { title: 'Pitbull Classic' }, labels: {} },
  },
  {
    id: 'plu',
    label: 'Soy atleta PLU',
    caption: 'Tu afiliación a PLU Argentina.',
    filename: 'plu.png',
    shareText: 'Ya soy socio de PLU ARG @pluarg',
    data: { kind: 'plu', athleteName: 'Juan Pérez', labels: {} },
  },
]

function renderModal(props = {}) {
  return render(
    <I18nProvider>
      <ShareStoryModal open onClose={() => {}} designs={designs} {...props} />
    </I18nProvider>,
  )
}

const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL

beforeEach(() => {
  let n = 0
  URL.createObjectURL = vi.fn(() => `blob:story-${(n += 1)}`)
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  URL.createObjectURL = originalCreateObjectURL
  URL.revokeObjectURL = originalRevokeObjectURL
  delete navigator.share
  delete navigator.canShare
})

describe('storyCardService', () => {
  it('arma la fecha del meet: rango en el mismo mes, un día o nada', () => {
    expect(formatStoryDateRange('2026-12-12T09:00:00-03:00', '2026-12-13T20:00:00-03:00')).toBe(
      '12–13 dic 2026',
    )
    expect(formatStoryDateRange('2026-05-18')).toBe('18 may 2026')
    expect(formatStoryDateRange(null)).toBe('')
  })

  it('el video se llama igual que la imagen, con su extensión', () => {
    expect(storyVideoFilename('plu-arg-historia-atleta-juan-perez.png', 'mp4')).toBe(
      'plu-arg-historia-atleta-juan-perez.mp4',
    )
    expect(storyVideoFilename('evento.png', 'webm')).toBe('evento.webm')
  })

  it('el nombre de archivo no lleva tildes ni espacios', () => {
    expect(storyCardFilename('event', 'María Gutiérrez', 'pitbull-classic-2026')).toBe(
      'plu-arg-historia-pitbull-classic-2026-maria-gutierrez.png',
    )
    expect(storyCardFilename('plu', 'Juan Pérez')).toBe('plu-arg-historia-atleta-juan-perez.png')
  })
})

describe('ShareStoryModal', () => {
  it('dibuja cada diseño y la vista previa es el PNG del elegido', async () => {
    renderModal()
    expect(await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })).toBeTruthy()
    expect(renderStoryCard).toHaveBeenCalledTimes(2)

    fireEvent.click(screen.getByRole('radio', { name: /Soy atleta PLU/ }))
    expect(screen.getByRole('radio', { name: /Soy atleta PLU/ }).getAttribute('aria-checked')).toBe(
      'true',
    )
    expect(await screen.findByRole('img', { name: /Soy atleta PLU/ })).toBeTruthy()
  })

  it('sin hoja nativa para archivos, "Compartir" descarga la pieza', async () => {
    renderModal()
    await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
    fireEvent.click(screen.getByRole('button', { name: 'Compartir' }))
    expect(downloadCard).toHaveBeenCalledWith(expect.any(Blob), 'evento.png')
    expect(screen.getByRole('status').textContent).toMatch(/quedó guardada/)
  })

  it('con hoja nativa comparte el archivo con el texto de la pieza', async () => {
    navigator.canShare = vi.fn(() => true)
    navigator.share = vi.fn(async () => {})
    renderModal()
    await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
    fireEvent.click(screen.getByRole('button', { name: 'Compartir' }))
    await waitFor(() => expect(navigator.share).toHaveBeenCalledTimes(1))
    const payload = navigator.share.mock.calls[0][0]
    expect(payload.text).toBe('Compito en Pitbull Classic @pluarg')
    expect(payload.files[0].name).toBe('evento.png')
    expect(downloadCard).not.toHaveBeenCalled()
  })

  it('con un solo diseño no ofrece elegir', async () => {
    renderModal({ designs: [designs[0]] })
    await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
    expect(screen.queryByRole('radiogroup')).toBeNull()
  })

  it('sin codificador de video no ofrece el formato video', async () => {
    renderModal()
    await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
    expect(screen.queryByRole('tab', { name: /^Video/ })).toBeNull()
    expect(renderStoryVideo).not.toHaveBeenCalled()
  })

  describe('en video', () => {
    beforeEach(() => {
      canRenderStoryVideo.mockReturnValue(true)
    })

    afterEach(() => {
      canRenderStoryVideo.mockReturnValue(false)
    })

    it('genera el video recién cuando se elige y lo descarga como MP4', async () => {
      renderModal()
      await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
      expect(renderStoryVideo).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole('tab', { name: /^Video/ }))
      await waitFor(() => expect(renderStoryVideo).toHaveBeenCalledTimes(1))
      expect(renderStoryVideo.mock.calls[0][0].kind).toBe('event')
      expect(await screen.findByLabelText(/Video de la historia: Compito en Pitbull Classic/)).toBeTruthy()

      fireEvent.click(screen.getByRole('button', { name: 'Descargar' }))
      const [blob, filename] = downloadCard.mock.calls[0]
      expect(blob.type).toBe('video/mp4')
      expect(filename).toBe('evento.mp4')
      await waitFor(() =>
        expect(screen.getByRole('status').textContent).toMatch(/el video quedó guardado/),
      )
    })

    it('comparte el video por la hoja nativa y no lo vuelve a generar', async () => {
      navigator.canShare = vi.fn(() => true)
      navigator.share = vi.fn(async () => {})
      renderModal()
      await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
      fireEvent.click(screen.getByRole('tab', { name: /^Video/ }))
      await screen.findByLabelText(/Video de la historia/)

      fireEvent.click(screen.getByRole('button', { name: 'Compartir' }))
      await waitFor(() => expect(navigator.share).toHaveBeenCalledTimes(1))
      const file = navigator.share.mock.calls[0][0].files[0]
      expect(file.name).toBe('evento.mp4')
      expect(file.type).toBe('video/mp4')

      // Ida y vuelta a imagen: el video queda guardado para ese diseño.
      fireEvent.click(screen.getByRole('tab', { name: /^Imagen/ }))
      fireEvent.click(screen.getByRole('tab', { name: /^Video/ }))
      await screen.findByLabelText(/Video de la historia/)
      expect(renderStoryVideo).toHaveBeenCalledTimes(1)
    })

    it('en iPhone guarda el video en Fotos por la hoja nativa, sin texto', async () => {
      const ua = vi
        .spyOn(navigator, 'userAgent', 'get')
        .mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148')
      navigator.canShare = vi.fn(() => true)
      navigator.share = vi.fn(async () => {})
      try {
        renderModal()
        await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
        fireEvent.click(screen.getByRole('tab', { name: /^Video/ }))
        await screen.findByLabelText(/Video de la historia/)

        // La indicación está antes de tocar: la hoja se abre sobre el modal.
        expect(screen.getByRole('status').textContent).toMatch(/tocá «Guardar video»/)
        fireEvent.click(screen.getByRole('button', { name: 'Guardar en Fotos' }))
        await waitFor(() => expect(navigator.share).toHaveBeenCalledTimes(1))
        const payload = navigator.share.mock.calls[0][0]
        expect(Object.keys(payload)).toEqual(['files'])
        expect(payload.files[0].name).toBe('evento.mp4')
        expect(downloadCard).not.toHaveBeenCalled()
        await waitFor(() =>
          expect(screen.getByRole('status').textContent).toMatch(/ya está en Fotos/),
        )
      } finally {
        ua.mockRestore()
      }
    })

    it('en Android el botón guarda en la galería', async () => {
      const ua = vi
        .spyOn(navigator, 'userAgent', 'get')
        .mockReturnValue('Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131.0 Mobile')
      try {
        renderModal()
        await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
        fireEvent.click(screen.getByRole('button', { name: 'Guardar en la galería' }))
        expect(downloadCard).toHaveBeenCalledWith(expect.any(Blob), 'evento.png')
        await waitFor(() =>
          expect(screen.getByRole('status').textContent).toMatch(/quedó en tu galería/),
        )
      } finally {
        ua.mockRestore()
      }
    })

    it('si el video falla, lo dice y deja la imagen disponible', async () => {
      renderStoryVideo.mockRejectedValueOnce(new Error('story_video_unsupported'))
      renderModal()
      await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
      fireEvent.click(screen.getByRole('tab', { name: /^Video/ }))
      await waitFor(() =>
        expect(screen.getByRole('status').textContent).toMatch(/No pudimos generar el video/),
      )
      expect(screen.getByRole('button', { name: 'Descargar' }).disabled).toBe(true)
      fireEvent.click(screen.getByRole('tab', { name: /^Imagen/ }))
      expect(screen.getByRole('button', { name: 'Descargar' }).disabled).toBe(false)
    })
  })
})
