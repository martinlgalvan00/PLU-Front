import { describe, expect, it } from 'vitest'
import { OPTIONAL_ATHLETE_DOCUMENT_KINDS } from '../shared/athleteDocuments.js'
import { MEMBERSHIP_REQUIREMENTS as enRequirements } from '../src/lib/content/en.js'
import { MEMBERSHIP_REQUIREMENTS as esRequirements } from '../src/lib/content/es.js'

describe('requisitos públicos de afiliación', () => {
  it('presenta el certificado médico como opcional y no como condición de pago', () => {
    expect(OPTIONAL_ATHLETE_DOCUMENT_KINDS).toEqual(['medical_certificate'])

    const esHealth = esRequirements.find((item) => item.id === 'health')
    const enHealth = enRequirements.find((item) => item.id === 'health')

    expect(esHealth).toBeTruthy()
    expect(enHealth).toBeTruthy()
    expect(esHealth.text).toMatch(/opcional/i)
    expect(esHealth.text).not.toMatch(/no se habilita el pago/i)
    expect(enHealth.text).toMatch(/optional/i)
    expect(enHealth.text).not.toMatch(/stays closed/i)
  })
})
