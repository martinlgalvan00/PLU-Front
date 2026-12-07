import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

const renderStoryCard = vi.fn(async (data) => new Blob([data.kind], { type: 'image/png' }))
const downloadCard = vi.fn()

vi.mock('../src/services/storyCardService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  renderStoryCard,
}))
vi.mock('../src/services/eventCardService.js', () => ({
  downloadCard,
  inlineImageAsDataUrl: vi.fn(async () => null),
}))

const { formatStoryDateRange, storyCardFilename } = await import(
  '../src/services/storyCardService.js'
)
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
})
