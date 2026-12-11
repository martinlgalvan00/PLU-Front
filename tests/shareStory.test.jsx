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

// La vista previa en vivo recorre la escena en un canvas: acá, sin dibujo real.
const prepareStoryScene = vi.fn(async () => ({ duration: 15 }))
const drawStoryFrame = vi.fn()

vi.mock('../src/services/storyCardService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  prepareStoryScene,
  drawStoryFrame,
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
  isGalaStory,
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
    shareText: 'Compito en Pitbull Classic @powerlifting.united.ar',
    data: { kind: 'event', athleteName: 'Juan Pérez', event: { title: 'Pitbull Classic' }, labels: {} },
  },
  {
    id: 'plu',
    label: 'Soy atleta PLU',
    caption: 'Tu afiliación a PLU Argentina.',
    filename: 'plu.png',
    shareText: 'Ya soy socio de PLU ARG @powerlifting.united.ar',
    // Sin titular: la pieza de siempre (con estilos y foto), no la gala.
    data: { kind: 'plu', athleteName: 'Juan Pérez', labels: {} },
  },
]

// La afiliación como la arma QrCredentialSection: con titular es la gala.
const pluGala = {
  ...designs[1],
  id: 'plu-gala',
  data: {
    kind: 'plu',
    athleteName: 'Juan Pérez',
    labels: { headlineTop: 'Soy atleta', headlineBottom: 'PLU Argentina', season: 'TEMPORADA 2026' },
    membership: { season: '2026', validUntil: '2027-01-31' },
  },
}

// El archivo para compartir está listo cuando se habilita guardar/descargar
// (la vista previa en vivo aparece antes, sin esperarlo).
const canvasContext = () =>
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({})

const fileReady = () =>
  waitFor(() =>
    expect(screen.getByRole('button', { name: /^(Descargar|Guardar)/ }).disabled).toBe(false),
  )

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
  // La vista previa en vivo pide el contexto del canvas (jsdom no lo tiene) y
  // puede hacerlo apenas después de terminar un test: el stub es de todo el archivo.
  canvasContext()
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

  it('la gala es "Compito en" y "Soy atleta PLU" con su titular', () => {
    expect(isGalaStory(designs[0].data)).toBe(true)
    expect(isGalaStory(pluGala.data)).toBe(true)
    expect(isGalaStory(designs[1].data)).toBe(false)
    expect(isGalaStory({ kind: 'ticket', event: { title: 'Pitbull Classic' } })).toBe(false)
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
    expect(payload.text).toBe('Compito en Pitbull Classic @powerlifting.united.ar')
    expect(payload.files[0].name).toBe('evento.png')
    expect(downloadCard).not.toHaveBeenCalled()
  })

  it('con un solo diseño no ofrece elegir', async () => {
    renderModal({ designs: [designs[0]] })
    await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
    expect(screen.queryByRole('radiogroup', { name: 'Diseño de la historia' })).toBeNull()
  })

  it('el estilo redibuja la pieza y volver a uno ya visto no la dibuja de nuevo', async () => {
    renderModal({ designs: [designs[1]] })
    await screen.findByRole('img', { name: /Soy atleta PLU/ })
    expect(renderStoryCard).toHaveBeenLastCalledWith(expect.objectContaining({ style: 'atlantico' }))

    fireEvent.click(screen.getByRole('radio', { name: 'Obsidiana' }))
    await waitFor(() => expect(renderStoryCard).toHaveBeenCalledTimes(2))
    expect(renderStoryCard).toHaveBeenLastCalledWith(expect.objectContaining({ style: 'obsidiana' }))
    expect(await screen.findByRole('img', { name: /Soy atleta PLU/ })).toBeTruthy()

    fireEvent.click(screen.getByRole('radio', { name: 'Atlántico' }))
    expect(screen.getByRole('radio', { name: 'Atlántico' }).getAttribute('aria-checked')).toBe('true')
    expect(await screen.findByRole('img', { name: /Soy atleta PLU/ })).toBeTruthy()
    expect(renderStoryCard).toHaveBeenCalledTimes(2)
  })

  it('"Compito en" es un solo video: gala sin foto de entrada, sin elegir diseño, cierre ni estilo', async () => {
    inlineImageAsDataUrl.mockResolvedValueOnce('data:image/png;base64,Zm90bw==')
    renderModal({ photoUrl: 'https://example.test/foto.jpg' })
    await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
    const event = renderStoryCard.mock.calls.find(([data]) => data.kind === 'event')[0]
    expect(event).toMatchObject({
      design: 'gala',
      mode: 'estetico',
      style: 'atlantico',
      intensity: 'cinematico',
      photoDataUrl: null,
    })
    expect(screen.queryByRole('radiogroup', { name: 'Diseño del video' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'Obsidiana' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Con mi foto' })).toBeNull()
    expect(screen.getByRole('tab', { name: /^Sin foto/ }).getAttribute('aria-selected')).toBe('true')

    // "Soy atleta PLU" sigue con su estilo de luz y su foto.
    fireEvent.click(screen.getByRole('radio', { name: /Soy atleta PLU/ }))
    expect(screen.getByRole('radio', { name: 'Obsidiana' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Con mi foto' })).toBeTruthy()
  })

  it('"Soy atleta PLU" es la misma gala: un solo video, sin foto de entrada y sin estilos', async () => {
    inlineImageAsDataUrl.mockResolvedValueOnce('data:image/png;base64,Zm90bw==')
    renderModal({ designs: [pluGala], photoUrl: 'https://example.test/foto.jpg' })
    await screen.findByRole('img', { name: /Soy atleta PLU/ })
    expect(renderStoryCard).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: 'plu',
        design: 'gala',
        mode: 'estetico',
        style: 'atlantico',
        intensity: 'cinematico',
        photoDataUrl: null,
      }),
    )
    expect(screen.queryByRole('radio', { name: 'Obsidiana' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Con mi foto' })).toBeNull()
    expect(screen.getByRole('tab', { name: /^Sin foto/ }).getAttribute('aria-selected')).toBe('true')

    fireEvent.click(screen.getByRole('tab', { name: /^Con foto/ }))
    await waitFor(() =>
      expect(renderStoryCard).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: 'plu', photoDataUrl: 'data:image/png;base64,Zm90bw==' }),
      ),
    )
  })

  it('"Compito en" con foto usa la de perfil y vuelve a sin foto', async () => {
    inlineImageAsDataUrl.mockResolvedValueOnce('data:image/png;base64,Zm90bw==')
    renderModal({ designs: [designs[0]], photoUrl: 'https://example.test/foto.jpg' })
    await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
    expect(renderStoryCard).toHaveBeenLastCalledWith(expect.objectContaining({ photoDataUrl: null }))
    // Sin foto no hay nada que cambiar.
    expect(screen.queryByRole('button', { name: 'Usar otra imagen' })).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: /^Con foto/ }))
    await waitFor(() =>
      expect(renderStoryCard).toHaveBeenLastCalledWith(
        expect.objectContaining({
          kind: 'event',
          design: 'gala',
          intensity: 'cinematico',
          photoDataUrl: 'data:image/png;base64,Zm90bw==',
        }),
      ),
    )
    expect(screen.getByRole('tab', { name: /^Con foto/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('button', { name: 'Usar otra imagen' })).toBeTruthy()

    // Volver a sin foto reusa el PNG ya dibujado: no se dibuja de nuevo.
    const calls = renderStoryCard.mock.calls.length
    fireEvent.click(screen.getByRole('tab', { name: /^Sin foto/ }))
    expect(screen.getByRole('tab', { name: /^Sin foto/ }).getAttribute('aria-selected')).toBe('true')
    await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
    expect(renderStoryCard.mock.calls.length).toBe(calls)
  })

  it('"Compito en" sin foto de perfil: con foto abre el selector y usa la imagen elegida', async () => {
    renderModal({ designs: [designs[0]] })
    await screen.findByRole('img', { name: /Compito en Pitbull Classic/ })
    const input = screen.getByTestId('share-story-image-input')
    const openPicker = vi.spyOn(input, 'click')

    fireEvent.click(screen.getByRole('tab', { name: /^Con foto/ }))
    expect(openPicker).toHaveBeenCalledTimes(1)
    // Hasta que no elige una imagen, sigue sin foto (cancelar no deja nada a medias).
    expect(screen.getByRole('tab', { name: /^Sin foto/ }).getAttribute('aria-selected')).toBe('true')

    fireEvent.change(input, {
      target: { files: [new File(['x'], 'tarima.jpg', { type: 'image/jpeg' })] },
    })
    await waitFor(() =>
      expect(renderStoryCard).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: 'event', photoDataUrl: 'data:image/jpeg;base64,ZWxlZ2lkYQ==' }),
      ),
    )
    expect(screen.getByRole('tab', { name: /^Con foto/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('button', { name: 'Cambiar imagen' })).toBeTruthy()
  })

  it('con foto de perfil se puede sacar de la pieza; sin foto no hay interruptor', async () => {
    inlineImageAsDataUrl.mockResolvedValueOnce('data:image/png;base64,Zm90bw==')
    renderModal({ designs: [designs[1]], photoUrl: 'https://example.test/foto.jpg' })
    await screen.findByRole('img', { name: /Soy atleta PLU/ })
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

    renderModal({ designs: [designs[1]] })
    await screen.findByRole('img', { name: /Soy atleta PLU/ })
    expect(screen.queryByRole('switch', { name: 'Con mi foto' })).toBeNull()
  })

  it('cualquier imagen del teléfono entra en la pieza; un archivo que no es imagen avisa', async () => {
    renderModal({ designs: [designs[1]] })
    await screen.findByRole('img', { name: /Soy atleta PLU/ })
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
      await fileReady()
      expect(screen.getByLabelText(/Video de la historia: Compito en Pitbull Classic/)).toBeTruthy()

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
      await fileReady()

      fireEvent.click(screen.getByRole('button', { name: 'Compartir' }))
      await waitFor(() => expect(navigator.share).toHaveBeenCalledTimes(1))
      const payload = navigator.share.mock.calls[0][0]
      const file = payload.files[0]
      expect(file.name).toBe('evento.mp4')
      expect(file.type).toBe('video/mp4')
      // Fuera de iPhone el texto viaja con el archivo (WhatsApp lo usa de pie).
      expect(payload.text).toBe('Compito en Pitbull Classic @powerlifting.united.ar')

      // Ida y vuelta a imagen: el video queda guardado para ese diseño.
      fireEvent.click(screen.getByRole('tab', { name: /^Imagen/ }))
      fireEvent.click(screen.getByRole('tab', { name: /^Video/ }))
      await fileReady()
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
        await fileReady()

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
        await fileReady()
        fireEvent.click(screen.getByRole('button', { name: 'Compartir' }))
        await waitFor(() => expect(navigator.share).toHaveBeenCalledTimes(1))
        // Con texto, iOS trata el envío como contenido mixto y esconde
        // Instagram y "Guardar": va el archivo solo.
        expect(Object.keys(navigator.share.mock.calls[0][0])).toEqual(['files'])
        // El texto se copia en el mismo toque, antes de abrir la hoja.
        expect(writeText).toHaveBeenCalledWith('Compito en Pitbull Classic @powerlifting.united.ar')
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
        await fileReady()
        fireEvent.click(screen.getByRole('button', { name: 'Guardar en la galería' }))
        expect(downloadCard).toHaveBeenCalledWith(expect.any(Blob), 'evento.mp4')
        await waitFor(() =>
          expect(screen.getByRole('status').textContent).toMatch(/el video quedó en tu galería/),
        )
      } finally {
        ua.mockRestore()
      }
    })

    it('el video arranca en 15 s y se puede pedir de 20 (sin cortos); cada duración se genera una vez', async () => {
      renderModal()
      await fileReady()
      expect(renderStoryVideo.mock.calls[0][1].duration).toBe(15)
      expect(screen.getByRole('tab', { name: /^15 s/ }).getAttribute('aria-selected')).toBe('true')
      expect(screen.getByRole('status').textContent).toMatch(/Video de 15 segundos/)
      for (const seconds of [5, 7]) expect(screen.queryByRole('tab', { name: new RegExp(`^${seconds} s`) })).toBeNull()

      fireEvent.click(screen.getByRole('tab', { name: /^20 s/ }))
      await waitFor(() => expect(renderStoryVideo).toHaveBeenCalledTimes(2))
      expect(renderStoryVideo.mock.calls[1][1].duration).toBe(20)
      await fileReady()
      await waitFor(() =>
        expect(screen.getByRole('status').textContent).toMatch(/Video de 20 segundos/),
      )

      // Volver a 15 usa el que ya estaba hecho.
      fireEvent.click(screen.getByRole('tab', { name: /^15 s/ }))
      await fileReady()
      expect(renderStoryVideo).toHaveBeenCalledTimes(2)

      // En imagen no hay duración que elegir.
      fireEvent.click(screen.getByRole('tab', { name: /^Imagen/ }))
      expect(screen.queryByRole('tab', { name: /^15 s/ })).toBeNull()
    })

    it('el video de "Compito en" con foto se genera aparte y lleva la foto', async () => {
      inlineImageAsDataUrl.mockResolvedValueOnce('data:image/png;base64,Zm90bw==')
      renderModal({ designs: [designs[0]], photoUrl: 'https://example.test/foto.jpg' })
      await fileReady()
      expect(renderStoryVideo.mock.calls[0][0].photoDataUrl).toBeNull()

      fireEvent.click(screen.getByRole('tab', { name: /^Con foto/ }))
      await waitFor(() => expect(renderStoryVideo).toHaveBeenCalledTimes(2))
      expect(renderStoryVideo.mock.calls[1][0]).toMatchObject({
        mode: 'estetico',
        intensity: 'cinematico',
        photoDataUrl: 'data:image/png;base64,Zm90bw==',
      })
      await fileReady()

      // El sin foto ya estaba hecho: volver no lo genera otra vez.
      fireEvent.click(screen.getByRole('tab', { name: /^Sin foto/ }))
      await fileReady()
      expect(renderStoryVideo).toHaveBeenCalledTimes(2)
    })

    it('el video de "Compito en" es siempre el estético, sin perfil ni cierre a elegir', async () => {
      renderModal()
      await fileReady()
      expect(renderStoryVideo.mock.calls[0][0]).toMatchObject({
        mode: 'estetico',
        intensity: 'cinematico',
        photoDataUrl: null,
      })
      expect(screen.queryByRole('tab', { name: /^Informativo/ })).toBeNull()
      expect(screen.queryByRole('tab', { name: /^Intenso/ })).toBeNull()
    })

    it('la guía de música dice desde dónde poner el tema según dónde explota el video', async () => {
      const withCount = [
        { ...designs[0], data: { ...designs[0].data, event: { title: 'Pitbull Classic', countdown: { text: 'Faltan 3 días', value: '3' } } } },
      ]
      renderModal({ designs: withCount })
      await fileReady()
      // Estético: el golpe es el del cierre (a los 11,05 s en el de 15 y a
      // los 15,95 s en el de 20).
      expect(screen.getByText(/unos 11 segundos antes del drop: el cierre explota/)).toBeTruthy()
      fireEvent.click(screen.getByRole('tab', { name: /^20 s/ }))
      expect(screen.getByText(/unos 16 segundos antes del drop: el cierre explota/)).toBeTruthy()
      // En imagen no hay guía de música.
      fireEvent.click(screen.getByRole('tab', { name: /^Imagen/ }))
      expect(screen.queryByText(/antes del drop/)).toBeNull()
    })

    it('la vista previa corre en vivo desde el principio, sin esperar el archivo, y se pausa y adelanta', async () => {
      renderModal()
      // Arranca sola (se ve apenas está la escena, antes de que el MP4 termine).
      const pause = await screen.findByRole('button', { name: 'Pausar el video' })
      expect(prepareStoryScene).toHaveBeenCalled()
      await waitFor(() => expect(drawStoryFrame).toHaveBeenCalled())
      expect(screen.getByText(/Vista previa sin sonido/)).toBeTruthy()

      fireEvent.click(pause)
      expect(await screen.findByText('Ver el video')).toBeTruthy()

      drawStoryFrame.mockClear()
      fireEvent.change(screen.getByRole('slider', { name: 'Avance del video' }), {
        target: { value: '5' },
      })
      expect(drawStoryFrame.mock.calls.at(-1)[2]).toBe(5)

      // Elegir 20 s prepara la escena de 20 s al instante.
      fireEvent.click(screen.getByRole('tab', { name: /^20 s/ }))
      await waitFor(() => expect(prepareStoryScene.mock.calls.at(-1)[1].duration).toBe(20))
    })

    it('mientras el archivo se arma, la vista previa ya corre y el botón muestra el avance', async () => {
      renderModal()
      await screen.findByRole('button', { name: 'Pausar el video' })
      expect(screen.getByRole('button', { name: /^Preparando \d+ %/ }).disabled).toBe(true)
      await fileReady()
      expect(screen.getByRole('button', { name: 'Compartir' }).disabled).toBe(false)
      expect(screen.getByRole('link', { name: 'Ver el archivo final' })).toBeTruthy()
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
