// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  MAX_PINNED_SECTIONS,
  readAdminDensity,
  readPinnedSections,
  resetAdminPreferences,
  togglePinnedSection,
  writeAdminDensity,
  writePinnedSections,
} from '../src/lib/adminPreferences.js'

/**
 * Preferencias de vista del panel (Personalizar). Son de este navegador y no
 * dan permisos: lo que se fija igual pasa por el filtro de secciones
 * permitidas en AdminShell. Acá se fija el contrato del almacenamiento.
 */
describe('adminPreferences', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('arranca en densidad automática y no guarda nada para ese valor', () => {
    expect(readAdminDensity()).toBe('auto')
    writeAdminDensity('compact')
    expect(readAdminDensity()).toBe('compact')
    writeAdminDensity('auto')
    expect(window.localStorage.getItem('plu-admin-density')).toBeNull()
    expect(readAdminDensity()).toBe('auto')
  })

  it('ignora una densidad guardada que no existe', () => {
    window.localStorage.setItem('plu-admin-density', 'gigante')
    expect(readAdminDensity()).toBe('auto')
  })

  it('fija y saca secciones respetando el tope', () => {
    let pinned = []
    for (const key of ['a', 'b', 'c', 'd', 'e', 'f']) pinned = togglePinnedSection(pinned, key)
    expect(pinned).toHaveLength(MAX_PINNED_SECTIONS)
    expect(pinned).not.toContain('f')
    expect(togglePinnedSection(pinned, 'b')).toEqual(['a', 'c', 'd', 'e'])
  })

  it('lee solo claves válidas, sin duplicados y hasta el tope', () => {
    window.localStorage.setItem(
      'plu-admin-pinned-sections',
      JSON.stringify(['events', 'events', 3, '', 'payments', 'a', 'b', 'c', 'd']),
    )
    expect(readPinnedSections()).toEqual(['events', 'payments', 'a', 'b', 'c'])
  })

  it('tolera JSON roto y borra la clave cuando no queda nada fijado', () => {
    window.localStorage.setItem('plu-admin-pinned-sections', '{roto')
    expect(readPinnedSections()).toEqual([])
    writePinnedSections(['events'])
    expect(readPinnedSections()).toEqual(['events'])
    writePinnedSections([])
    expect(window.localStorage.getItem('plu-admin-pinned-sections')).toBeNull()
  })

  it('restablecer borra densidad y fijadas', () => {
    writeAdminDensity('comfortable')
    writePinnedSections(['events'])
    resetAdminPreferences()
    expect(readAdminDensity()).toBe('auto')
    expect(readPinnedSections()).toEqual([])
  })
})
