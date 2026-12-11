// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AthleteGateGuide, { ATHLETE_GUIDE_CHAPTERS } from '../src/components/ui/AthleteGateGuide.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import es from '../src/i18n/locales/gateGuide.es.js'
import en from '../src/i18n/locales/gateGuide.en.js'

function renderGuide() {
  return render(
    <I18nProvider>
      <AthleteGateGuide />
    </I18nProvider>,
  )
}

const video = () => document.querySelector('video')

beforeEach(() => {
  window.localStorage.clear()
  window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve())
})

afterEach(cleanup)

describe('AthleteGateGuide', () => {
  it('lista los siete videos del ingreso a competir, con la introducción primero', () => {
    renderGuide()
    expect(screen.getByRole('heading', { name: 'Cómo entrar a competir' })).toBeTruthy()
    const chapters = screen.getByRole('list', { name: 'Videos sobre tu ingreso al torneo' })
    expect(chapters.querySelectorAll('li')).toHaveLength(ATHLETE_GUIDE_CHAPTERS.length)
    // Antes del play no hay video: solo el póster, que baja en diferido.
    expect(video()).toBeNull()
    const poster = document.querySelector('.ticket-guide__player img')
    expect(poster.getAttribute('src')).toBe('/tutorials/atleta/como-funciona.webp')
    expect(poster.getAttribute('loading')).toBe('lazy')
    fireEvent.click(screen.getByRole('button', { name: /Ver el video/ }))
    expect(video().getAttribute('src')).toBe('/tutorials/atleta/como-funciona.mp4')
  })

  it('el capítulo del código explica qué dictar y qué hacer sin QR ni código', () => {
    renderGuide()
    fireEvent.click(screen.getByRole('button', { name: /Si el QR no se lee/ }))
    expect(video().getAttribute('src')).toBe('/tutorials/atleta/codigo.mp4')
    for (const text of es.athleteGuide.chapters.codigo.steps) expect(screen.getByText(text)).toBeTruthy()
  })

  it('recuerda lo visto aparte de la guía de entradas', () => {
    renderGuide()
    fireEvent.click(screen.getByRole('button', { name: /Ver el video/ }))
    fireEvent.ended(video())
    expect(screen.getByText('1 de 7 vistos')).toBeTruthy()
    expect(JSON.parse(window.localStorage.getItem('plu:athlete-guide:watched'))).toEqual(['comoFunciona'])
    expect(window.localStorage.getItem('plu:ticket-guide:watched')).toBeNull()
  })

  it('cada capítulo tiene título, resumen y pasos en los dos idiomas', () => {
    for (const messages of [es, en]) {
      for (const { id } of ATHLETE_GUIDE_CHAPTERS) {
        const copy = messages.athleteGuide.chapters[id]
        expect(copy.title && copy.summary).toBeTruthy()
        expect(copy.steps.length).toBeGreaterThan(0)
      }
      expect(Object.keys(messages.ticketGuide.chapters)).toEqual(
        Object.keys(es.ticketGuide.chapters),
      )
    }
  })
})
