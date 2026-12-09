import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

const renderStoryCard = vi.fn(async (data) => new Blob([data.kind], { type: 'image/png' }))
const renderStoryThumbnail = vi.fn(async (data) => new Blob([data.design], { type: 'image/jpeg' }))
const storyImageFromFile = vi.fn(async (file) => {
  if (!file.type.startsWith('image/')) throw new Error('story_image_invalid')
  return 'data:image/jpeg;base64,ZWxlZ2lkYQ=='
})
const downloadCard = vi.fn()

vi.mock('../src/services/storyCardService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  renderStoryCard,
  renderStoryThumbnail,
  storyImageFromFile,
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

const {
  STORY_DESIGNS,
  STORY_DESIGNS_SOON,
  STORY_STYLES,
  formatStoryDateRange,
  isEventStory,
  storyCardFilename,
  storyDesign,
  storyStyle,
} = await import(
  '../src/services/storyCardService.js'
)
const { storyVideoFilename } = await import('../src/services/storyVideoService.js')
const { inlineImageAsDataUrl } = await import('../src/services/eventCardService.js')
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

  it('los estilos ofrecidos son atlántico y obsidiana; cualquier otro cae en el de base', () => {
    expect(STORY_STYLES).toEqual(['atlantico', 'obsidiana'])
    expect(storyStyle('obsidiana')).toBe('obsidiana')
    expect(storyStyle('neon')).toBe('atlantico')
    expect(storyStyle(undefined)).toBe('atlantico')
    expect(storyStyle('toString')).toBe('atlantico')
  })

  it('los diseños del video: se elige gala, nacional viene después; cualquier otro cae en gala', () => {
    expect(STORY_DESIGNS).toEqual(['gala'])
    expect(STORY_DESIGNS_SOON).toEqual(['nacional'])
    expect(storyDesign('gala')).toBe('gala')
    expect(storyDesign('nacional')).toBe('gala')
    expect(storyDesign('otro')).toBe('gala')
    expect(storyDesign(undefined)).toBe('gala')
  })

  it('solo "Compito en" con torneo ofrece diseños', () => {
    expect(isEventStory(designs[0].data)).toBe(true)
    expect(isEventStory(designs[1].data)).toBe(false)
    expect(isEventStory({ kind: 'ticket', event: { title: 'Pitbull Classic' } })).toBe(false)
    expect(isEventStory({ kind: 'event', event: { title: '' } })).toBe(false)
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
    expect(screen.queryByRole('radiogroup', { name: 'Diseño de la historia' })).toBeNull()
  })

  it('el estilo redibuja la pieza y volver a uno ya visto no la dibuja de nuevo', async () => {
    renderModal({ designs: [designs[0]] })
    await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
    expect(renderStoryCard).toHaveBeenLastCalledWith(expect.objectContaining({ style: 'atlantico' }))

    fireEvent.click(screen.getByRole('radio', { name: 'Obsidiana' }))
    await waitFor(() => expect(renderStoryCard).toHaveBeenCalledTimes(2))
    expect(renderStoryCard).toHaveBeenLastCalledWith(expect.objectContaining({ style: 'obsidiana' }))
    expect(await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })).toBeTruthy()

    fireEvent.click(screen.getByRole('radio', { name: 'Atlántico' }))
    expect(screen.getByRole('radio', { name: 'Atlántico' }).getAttribute('aria-checked')).toBe('true')
    expect(await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })).toBeTruthy()
    expect(renderStoryCard).toHaveBeenCalledTimes(2)
  })

  it('el selector muestra gala elegida y nacional como "Próximamente", sin poder elegirlo', async () => {
    renderModal()
    await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
    const group = screen.getByRole('radiogroup', { name: 'Diseño del video' })
    expect(group.querySelectorAll('[role="radio"]')).toHaveLength(2)
    await waitFor(() => expect(renderStoryThumbnail).toHaveBeenCalledTimes(2))
    expect(renderStoryThumbnail.mock.calls.map(([data]) => data.design)).toEqual(['gala', 'nacional'])
    expect(screen.getByRole('radio', { name: 'Gala' }).getAttribute('aria-checked')).toBe('true')
    const soon = screen.getByRole('radio', { name: /Nacional/ })
    expect(soon.hasAttribute('disabled')).toBe(true)
    expect(soon.textContent).toContain('Próximamente')
    expect(screen.getByRole('radio', { name: 'Obsidiana' })).toBeTruthy()

    fireEvent.click(soon)
    expect(renderStoryCard).not.toHaveBeenCalledWith(expect.objectContaining({ design: 'nacional' }))

    // "Soy atleta PLU" no tiene diseños: sin selector y con su estilo de luz.
    fireEvent.click(screen.getByRole('radio', { name: /Soy atleta PLU/ }))
    expect(screen.queryByRole('radiogroup', { name: 'Diseño del video' })).toBeNull()
    expect(screen.getByRole('radio', { name: 'Obsidiana' })).toBeTruthy()
  })

  it('con foto de perfil se puede sacar de la pieza; sin foto no hay interruptor', async () => {
    inlineImageAsDataUrl.mockResolvedValueOnce('data:image/png;base64,Zm90bw==')
    renderModal({ designs: [designs[0]], photoUrl: 'https://example.test/foto.jpg' })
    await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
    expect(renderStoryCard).toHaveBeenLastCalledWith(
      expect.objectContaining({ photoDataUrl: 'data:image/png;base64,Zm90bw==' }),
    )

    const toggle = screen.getByRole('switch', { name: 'Con mi foto' })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    await waitFor(() =>
      expect(renderStoryCard).toHaveBeenLastCalledWith(expect.objectContaining({ photoDataUrl: null })),
    )
    cleanup()

    renderModal({ designs: [designs[0]] })
    await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
    expect(screen.queryByRole('switch', { name: 'Con mi foto' })).toBeNull()
  })

  it('cualquier imagen del teléfono entra en la pieza; un archivo que no es imagen avisa', async () => {
    renderModal({ designs: [designs[0]] })
    await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
    const input = screen.getByTestId('share-story-image-input')

    fireEvent.change(input, { target: { files: [new File(['x'], 'notas.txt', { type: 'text/plain' })] } })
    expect(await screen.findByRole('alert')).toBeTruthy()

    const image = new File(['x'], 'gimnasio.jpg', { type: 'image/jpeg' })
    fireEvent.change(input, { target: { files: [image] } })
    await waitFor(() =>
      expect(renderStoryCard).toHaveBeenLastCalledWith(
        expect.objectContaining({ photoDataUrl: 'data:image/jpeg;base64,ZWxlZ2lkYQ==' }),
      ),
    )
    expect(storyImageFromFile).toHaveBeenLastCalledWith(image)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('switch', { name: 'Con imagen' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('button', { name: 'Cambiar imagen' })).toBeTruthy()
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

    it('el video es el formato de entrada, se prepara solo al abrir y se descarga como MP4', async () => {
      renderModal()
      expect(screen.getByRole('tab', { name: /^Video/ }).getAttribute('aria-selected')).toBe('true')
      // Sin tocar nada: apenas está el PNG del diseño elegido, arranca su video.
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
      const payload = navigator.share.mock.calls[0][0]
      const file = payload.files[0]
      expect(file.name).toBe('evento.mp4')
      expect(file.type).toBe('video/mp4')
      // Fuera de iPhone el texto viaja con el archivo (WhatsApp lo usa de pie).
      expect(payload.text).toBe('Compito en Pitbull Classic @pluarg')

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

    it('en iPhone "Compartir" manda el video solo y deja el texto copiado', async () => {
      const ua = vi
        .spyOn(navigator, 'userAgent', 'get')
        .mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148')
      const writeText = vi.fn(async () => {})
      const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
      navigator.canShare = vi.fn(() => true)
      navigator.share = vi.fn(async () => {})
      try {
        renderModal()
        await screen.findByLabelText(/Video de la historia/)
        fireEvent.click(screen.getByRole('button', { name: 'Compartir' }))
        await waitFor(() => expect(navigator.share).toHaveBeenCalledTimes(1))
        // Con texto, iOS trata el envío como contenido mixto y esconde
        // Instagram y "Guardar": va el archivo solo.
        expect(Object.keys(navigator.share.mock.calls[0][0])).toEqual(['files'])
        // El texto se copia en el mismo toque, antes de abrir la hoja.
        expect(writeText).toHaveBeenCalledWith('Compito en Pitbull Classic @pluarg')
        expect(writeText.mock.invocationCallOrder[0]).toBeLessThan(
          navigator.share.mock.invocationCallOrder[0],
        )
        await waitFor(() =>
          expect(screen.getByRole('status').textContent).toMatch(/el texto quedó copiado/i),
        )
      } finally {
        ua.mockRestore()
        if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
        else delete navigator.clipboard
      }
    })

    it('en Android el botón guarda el video en la galería', async () => {
      const ua = vi
        .spyOn(navigator, 'userAgent', 'get')
        .mockReturnValue('Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131.0 Mobile')
      try {
        renderModal()
        await screen.findByLabelText(/Video de la historia/)
        fireEvent.click(screen.getByRole('button', { name: 'Guardar en la galería' }))
        expect(downloadCard).toHaveBeenCalledWith(expect.any(Blob), 'evento.mp4')
        await waitFor(() =>
          expect(screen.getByRole('status').textContent).toMatch(/el video quedó en tu galería/),
        )
      } finally {
        ua.mockRestore()
      }
    })

    it('el video arranca en 20 s y se puede pedir de 5, 7 o 15; cada duración se genera una vez', async () => {
      renderModal()
      await screen.findByLabelText(/Video de la historia/)
      expect(renderStoryVideo.mock.calls[0][1].duration).toBe(20)
      expect(screen.getByRole('tab', { name: /^20 s/ }).getAttribute('aria-selected')).toBe('true')
      expect(screen.getByRole('status').textContent).toMatch(/Video de 20 segundos/)
      for (const seconds of [5, 7, 15]) expect(screen.getByRole('tab', { name: new RegExp(`^${seconds} s`) })).toBeTruthy()

      fireEvent.click(screen.getByRole('tab', { name: /^15 s/ }))
      await waitFor(() => expect(renderStoryVideo).toHaveBeenCalledTimes(2))
      expect(renderStoryVideo.mock.calls[1][1].duration).toBe(15)
      await screen.findByLabelText(/Video de la historia/)
      await waitFor(() =>
        expect(screen.getByRole('status').textContent).toMatch(/Video de 15 segundos/),
      )

      // Volver a 20 usa el que ya estaba hecho.
      fireEvent.click(screen.getByRole('tab', { name: /^20 s/ }))
      await screen.findByLabelText(/Video de la historia/)
      expect(renderStoryVideo).toHaveBeenCalledTimes(2)

      // En imagen no hay duración que elegir.
      fireEvent.click(screen.getByRole('tab', { name: /^Imagen/ }))
      expect(screen.queryByRole('tab', { name: /^20 s/ })).toBeNull()
    })

    it('el cierre es estético por defecto y se puede pedir el informativo', async () => {
      renderModal()
      await screen.findByLabelText(/Video de la historia/)
      expect(screen.getByRole('tab', { name: /^Estético/ }).getAttribute('aria-selected')).toBe('true')
      expect(renderStoryVideo.mock.calls[0][0].mode).toBe('estetico')
      expect(renderStoryCard.mock.calls.find(([data]) => data.kind === 'event')[0].mode).toBe('estetico')

      fireEvent.click(screen.getByRole('tab', { name: /^Informativo/ }))
      await waitFor(() => expect(renderStoryVideo).toHaveBeenCalledTimes(2))
      expect(renderStoryVideo.mock.calls[1][0].mode).toBe('informativo')
      await waitFor(() =>
        expect(renderStoryCard.mock.calls.some(([data]) => data.mode === 'informativo')).toBe(true),
      )
    })

    it('la guía de música dice desde dónde poner el tema según dónde explota el video', async () => {
      const withCount = [
        { ...designs[0], data: { ...designs[0].data, event: { title: 'Pitbull Classic', countdown: { text: 'Faltan 3 días', value: '3' } } } },
      ]
      renderModal({ designs: withCount })
      await screen.findByLabelText(/Video de la historia/)
      // Estético: el golpe es el del cierre (a los 14,8 s en el de 20).
      expect(screen.getByText(/unos 15 segundos antes del drop: el cierre explota/)).toBeTruthy()
      fireEvent.click(screen.getByRole('tab', { name: /^7 s/ }))
      expect(screen.getByText(/unos 5 segundos antes del drop/)).toBeTruthy()
      // Informativo: 7 s explota de entrada; 15 s, en el drop del número.
      fireEvent.click(screen.getByRole('tab', { name: /^Informativo/ }))
      expect(screen.getByText(/poné tu tema desde el estribillo/)).toBeTruthy()
      fireEvent.click(screen.getByRole('tab', { name: /^15 s/ }))
      expect(screen.getByText(/unos 6 segundos antes del drop/)).toBeTruthy()
      // En imagen no hay guía de música.
      fireEvent.click(screen.getByRole('tab', { name: /^Imagen/ }))
      expect(screen.queryByText(/antes del drop/)).toBeNull()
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
