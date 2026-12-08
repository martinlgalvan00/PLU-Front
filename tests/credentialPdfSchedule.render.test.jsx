import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import CredentialPdfSheet from '../src/components/ui/CredentialPdfSheet.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { TEXT_LAYER_SELECTOR } from '../src/services/ticketPdfService.js'

// Persona ficticia. La credencial dice cuándo compite el atleta.
function sheet(props) {
  return render(
    <I18nProvider>
      <CredentialPdfSheet name="Lucía Ferraro" season="2026" memberCode="PLU-ARG-0000" {...props} />
    </I18nProvider>,
  )
}

afterEach(cleanup)

describe('CredentialPdfSheet — día y tanda', () => {
  it('con torneo y tanda asignada muestra el día, la tanda y la logística', () => {
    const { container } = sheet({
      eventTitle: 'Pitbull Classic 2026',
      schedule: 'Día 1 · sáb 12 dic · Ronda 3.A',
      sessionDetail: 'Inicio 14:00 · Plataforma 1',
    })
    const cell = container.querySelector('.ticket-pdf__cell--schedule')
    expect(cell.querySelector('dt').textContent).toBe('Día y tanda')
    expect(cell.querySelector('dd').textContent).toContain('Día 1 · sáb 12 dic · Ronda 3.A')
    expect(cell.querySelector('.ticket-pdf__schedule-detail').textContent).toBe('Inicio 14:00 · Plataforma 1')
    // Hoja con torneo: el QR cede lugar para que entren todos los datos.
    expect(container.querySelector('.ticket-pdf--credential-meet')).toBeTruthy()
  })

  it('el día y la tanda entran en la capa de texto del PDF (se pueden buscar)', () => {
    const { container } = sheet({ eventTitle: 'Pitbull Classic 2026', schedule: 'Día 2 · dom 13 dic · Ronda 9.B' })
    const texts = [...container.querySelectorAll(TEXT_LAYER_SELECTOR)].map((node) => node.textContent)
    expect(texts.some((text) => text.includes('Ronda 9.B'))).toBe(true)
  })

  it('inscripto sin tanda todavía: "A confirmar"', () => {
    const { container } = sheet({ eventTitle: 'Pitbull Classic 2026' })
    expect(container.querySelector('.ticket-pdf__cell--schedule dd').textContent).toBe('A confirmar')
  })

  it('con la grilla cargada: casilleros de pase y la portada del evento', () => {
    const { container } = sheet({
      eventTitle: 'Pitbull Classic 2026',
      schedule: 'Día 1 · sáb 12 dic · Ronda 3.A',
      slots: [
        { key: 'day', label: 'Día', value: '1', note: 'sáb 12 dic' },
        { key: 'session', label: 'Ronda', value: '3.A', note: '' },
        { key: 'starts', label: 'Inicio', value: '14:00', note: '' },
        { key: 'platform', label: 'Plataforma', value: '1', note: '' },
      ],
    })
    const slots = [...container.querySelectorAll('.ticket-pdf__slot')].map((slot) => [
      slot.querySelector('dt').textContent,
      slot.querySelector('.ticket-pdf__slot-value').textContent,
    ])
    expect(slots).toEqual([
      ['Día', '1'],
      ['Ronda', '3.A'],
      ['Inicio', '14:00'],
      ['Plataforma', '1'],
    ])
    expect(container.querySelector('.ticket-pdf__slot--day').textContent).toContain('sáb 12 dic')
    // El renglón de texto no se repite debajo de los casilleros.
    expect(container.querySelector('.ticket-pdf__cell--schedule')).toBeNull()
    expect(container.querySelector('.ticket-pdf__banner-title').textContent).toBe('Pitbull Classic 2026')
  })

  it('sin torneo por delante no hay renglón de día y tanda', () => {
    const { container } = sheet({})
    expect(container.querySelector('.ticket-pdf__cell--schedule')).toBeNull()
    expect(container.querySelector('.ticket-pdf--credential-meet')).toBeNull()
    expect(container.querySelector('.ticket-pdf__lineup')).toBeNull()
    expect(container.querySelector('.ticket-pdf__banner-title').textContent).toBe('Credencial 2026')
  })
})
