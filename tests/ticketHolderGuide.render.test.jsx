// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import TicketHolderGuide from '../src/components/ui/TicketHolderGuide.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import es from '../src/i18n/locales/gateGuide.es.js'

function renderGuide(props = {}) {
  return render(
    <I18nProvider>
      <TicketHolderGuide {...props} />
    </I18nProvider>,
  )
}

const video = () => document.querySelector('video')

beforeEach(() => {
  window.localStorage.clear()
  // jsdom no reproduce video.
  window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve())
})

afterEach(cleanup)

describe('TicketHolderGuide', () => {
  it('lista los videos y no reproduce nada hasta que la persona da play', () => {
    renderGuide()
    const chapters = screen.getByRole('list', { name: 'Videos sobre tu entrada' })
    expect(chapters.querySelectorAll('li')).toHaveLength(5)
    expect(screen.getByText('Cómo funciona')).toBeTruthy()
    expect(screen.getByText('Qué pasa en la puerta')).toBeTruthy()
    expect(screen.queryByText('Si sos entrenador')).toBeNull()
    expect(screen.getByText('Entrar con tu QR')).toBeTruthy()
    // Sin play no hay video ni pedido del .mp4: solo el póster en diferido.
    expect(video()).toBeNull()
    const poster = document.querySelector('.ticket-guide__player img')
    expect(poster.getAttribute('src')).toBe('/tutorials/entradas/como-funciona.webp')
    expect(poster.getAttribute('loading')).toBe('lazy')
    expect(window.HTMLMediaElement.prototype.play).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /Ver el video/ }))
    expect(video().getAttribute('src')).toBe('/tutorials/entradas/como-funciona.mp4')
    expect(video().getAttribute('poster')).toBe('/tutorials/entradas/como-funciona.webp')
    expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalled()
  })

  it('elegir un capítulo lo carga y deja los pasos en texto como alternativa', () => {
    renderGuide()
    fireEvent.click(screen.getByRole('button', { name: /Sin señal o en papel/ }))
    expect(video().getAttribute('src')).toBe('/tutorials/entradas/sin-senal.mp4')
    expect(
      screen.getByRole('button', { name: /Sin señal o en papel/ }).getAttribute('aria-current'),
    ).toBe('step')
    for (const text of es.ticketGuide.chapters.sinSenal.steps)
      expect(screen.getByText(text)).toBeTruthy()
  })

  it('al terminar marca el video como visto, lo recuerda y ofrece el siguiente', () => {
    renderGuide()
    fireEvent.click(screen.getByRole('button', { name: /Ver el video/ }))
    fireEvent.ended(video())
    expect(screen.getByText('1 de 5 vistos')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Siguiente.*Entrar con tu QR/ }))
    expect(video().getAttribute('src')).toBe('/tutorials/entradas/entrar.mp4')

    cleanup()
    renderGuide()
    expect(screen.getByText('1 de 5 vistos')).toBeTruthy()
  })

  it('en tandas y horarios lleva al cronograma de cada torneo de la cuenta', () => {
    const onNavigate = vi.fn()
    renderGuide({
      events: [{ slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' }],
      onNavigate,
    })
    expect(screen.queryByRole('button', { name: /Ver el cronograma/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Tandas y horarios/ }))
    fireEvent.click(
      screen.getByRole('button', { name: 'Ver el cronograma de Pitbull Classic 2026' }),
    )
    expect(onNavigate).toHaveBeenCalledWith('events', { eventSlug: 'pitbull-classic-2026' })
  })

  it('con una entrada de entrenador suma el capítulo de los dos QR', () => {
    renderGuide({ coach: true })
    const chapters = screen.getByRole('list', { name: 'Videos sobre tu entrada' })
    expect(chapters.querySelectorAll('li')).toHaveLength(6)
    fireEvent.click(screen.getByRole('button', { name: /Si sos entrenador/ }))
    expect(video().getAttribute('src')).toBe('/tutorials/entradas/entrenador.mp4')
    for (const text of es.ticketGuide.chapters.entrenador.steps)
      expect(screen.getByText(text)).toBeTruthy()
  })

  it('si el video no carga, lo dice y abre los pasos', () => {
    renderGuide()
    fireEvent.click(screen.getByRole('button', { name: /Ver el video/ }))
    fireEvent.error(video())
    expect(screen.getByRole('status').textContent).toMatch(/no carga/)
    expect(document.querySelector('details').open).toBe(true)
  })
})
