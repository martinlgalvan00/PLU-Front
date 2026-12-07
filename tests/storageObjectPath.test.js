import { describe, expect, it } from 'vitest'
import { isSafeStorageObjectPath } from '../server/lib/validate.js'

describe('ruta de archivo que registra el cliente', () => {
  it('acepta las rutas que generan nuestras URLs de subida', () => {
    expect(
      isSafeStorageObjectPath('3f2b5d1e-1111-4222-8333-444455556666/1733400000000-comprobante (1).pdf'),
    ).toBe(true)
    expect(
      isSafeStorageObjectPath('3f2b5d1e-1111-4222-8333-444455556666/dni_front/1733400000000-dni.jpg'),
    ).toBe(true)
  })

  it('rechaza saltos de carpeta y rutas que no tienen esa forma', () => {
    for (const path of [
      '3f2b5d1e-1111-4222-8333-444455556666/../otra-orden/1-x.pdf',
      'orden/..',
      'orden/.',
      'solo-un-segmento.pdf',
      '/orden/1-x.pdf',
      'orden//1-x.pdf',
      'orden/1-x.pdf%2F..',
      'a/b/c/d/1-x.pdf',
      '',
      null,
    ]) {
      expect(isSafeStorageObjectPath(path), String(path)).toBe(false)
    }
  })
})

describe('archivos del atleta: dueño y forma de la ruta', () => {
  const ATHLETE = '3f2b5d1e-1111-4222-8333-444455556666'

  it('acepta su carpeta y rechaza un salto a la de otro', async () => {
    const { assertAthleteOwnsDocumentPath, assertAthleteOwnsPath } = await import(
      '../server/modules/athletes/supabaseAthleteRepository.js'
    )
    expect(() => assertAthleteOwnsPath(ATHLETE, `${ATHLETE}/1-foto.jpg`)).not.toThrow()
    expect(() => assertAthleteOwnsPath(ATHLETE, `${ATHLETE}/../otro/1-foto.jpg`)).toThrow()
    expect(() =>
      assertAthleteOwnsDocumentPath(ATHLETE, 'certificate', `${ATHLETE}/certificate/1-a.pdf`),
    ).not.toThrow()
    expect(() =>
      assertAthleteOwnsDocumentPath(ATHLETE, 'certificate', `${ATHLETE}/certificate/../../otro/certificate/1-a.pdf`),
    ).toThrow()
    expect(() =>
      assertAthleteOwnsDocumentPath(ATHLETE, 'certificate', `otro-atleta/certificate/1-a.pdf`),
    ).toThrow()
  })
})
