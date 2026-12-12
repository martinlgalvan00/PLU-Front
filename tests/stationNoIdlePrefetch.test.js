import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// App.jsx es demasiado grande para montarlo en un test unitario: se fija la
// regla en el código, como otros contratos del repo.
const app = readFileSync(join(process.cwd(), 'src', 'App.jsx'), 'utf8')

describe('el teléfono de la puerta no baja vistas que no usa', () => {
  it('corta la precarga en segundo plano en el puesto y para la cuenta de puerta', () => {
    const effect = app.slice(app.indexOf('const sessionSeesAdmin'), app.indexOf('prefetchViewsWhenIdle(views)'))
    expect(effect).toMatch(
      /if \(matchSecurityGateRoute\(\) \|\| sessionRole === 'seguridad_plu_arg'\) return undefined/,
    )
  })

  it('la caja del evento tampoco precarga el resto del sitio', () => {
    const effect = app.slice(app.indexOf('const sessionSeesAdmin'), app.indexOf('prefetchViewsWhenIdle(views)'))
    expect(effect).toMatch(/if \(matchCashDeskRoute\(\)\) return undefined/)
  })
})
