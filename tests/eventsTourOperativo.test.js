import { afterEach, describe, expect, it } from 'vitest'
import adminEs from '../src/i18n/locales/admin.es.js'
import { translate } from '../src/i18n/translate.js'
import { getEventsTourSteps } from '../src/lib/adminTourSteps.js'

const t = (key, vars) => translate({ admin: adminEs }, key, vars)

afterEach(() => {
  document.body.innerHTML = ''
})

describe('recorrido de Eventos y el operativo del día', () => {
  it('sin los paneles del torneo a la vista, no suma pasos que esperarían en blanco', () => {
    expect(getEventsTourSteps(t)).toHaveLength(4)
  })

  it('con el tablero y la planilla montados, los explica con texto real', () => {
    document.body.innerHTML =
      '<div class="admin-command-center__kpis"></div><form class="admin-paper-digitization__form"></form>'
    const steps = getEventsTourSteps(t)
    expect(steps.map((step) => step.target).slice(4)).toEqual([
      '.admin-command-center__kpis',
      '.admin-paper-digitization__form',
    ])
    expect(steps[4].title).toBe('Operativo en vivo')
    expect(steps[5].body).toContain('hora del papel')
    expect(steps.every((step) => !step.title.startsWith('admin.'))).toBe(true)
  })
})
