import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import adminEs from '../src/i18n/locales/admin.es.js'
import { translate } from '../src/i18n/translate.js'
import { ADMIN_SECTION_TOURS, FROZEN_TOUR_TARGETS } from '../src/lib/adminTourSteps.js'

const t = (key, vars) => translate({ admin: adminEs }, key, vars)
const SRC = resolve(import.meta.dirname, '../src')
const DATA_TOUR = /^\[data-tour="([a-z0-9-]+)"\]$/

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.jsx?$/.test(name) && !/\.(stories|test)\./.test(name) ? [path] : []
  })
}

/**
 * Todos los pasos, también los que se suman solo con su panel montado
 * (`mountedOnly`): se montan los blancos congelados para que aparezcan.
 */
function allSteps() {
  for (const target of FROZEN_TOUR_TARGETS) {
    const el = document.createElement('div')
    if (target.startsWith('#')) el.id = target.slice(1)
    else el.className = target.slice(1)
    document.body.append(el)
  }
  const tours = Object.values(ADMIN_SECTION_TOURS)
  return tours.flatMap((tour) => tour.getSteps(t).map((step) => ({ tour: tour.id, ...step })))
}

describe('anclas de los recorridos del panel', () => {
  let steps
  let anchorsInCode

  beforeAll(() => {
    steps = allSteps()
    anchorsInCode = new Set()
    for (const file of sourceFiles(SRC)) {
      for (const match of readFileSync(file, 'utf8').matchAll(/data-tour="([a-z0-9-]+)"/g)) {
        anchorsInCode.add(match[1])
      }
    }
  })

  it('cada paso apunta a un data-tour, salvo las pantallas congeladas', () => {
    const fragile = steps.filter(
      (step) => !DATA_TOUR.test(step.target) && !FROZEN_TOUR_TARGETS.includes(step.target),
    )
    expect(fragile.map((step) => `${step.tour}: ${step.target}`)).toEqual([])
  })

  it('cada data-tour que usa un paso existe en algún componente', () => {
    const missing = steps
      .map((step) => step.target.match(DATA_TOUR)?.[1])
      .filter((anchor) => anchor && !anchorsInCode.has(anchor))
    expect([...new Set(missing)]).toEqual([])
  })

  it('ningún paso queda con texto sin traducir', () => {
    expect(steps.filter((step) => step.title.startsWith('admin.') || step.body.startsWith('admin.'))).toEqual([])
  })
})
