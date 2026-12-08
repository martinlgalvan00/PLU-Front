import { describe, expect, it } from 'vitest'
import { createDocumentSigner } from '../server/lib/documentSigning.js'
import {
  buildEventDocumentSnapshot,
  contingencyListReference,
  currentSubjectState,
  documentSuffix,
  eventDocumentEligibility,
  formatVerificationCode,
  generateVerificationCode,
  maskHolderName,
  normalizeListPartition,
  normalizeVerificationCode,
  prepareOfficialDocument,
  publicVerificationView,
  verifyStoredDocument,
} from '../server/modules/documents/officialDocuments.js'

const signer = createDocumentSigner({ NODE_ENV: 'test' })
const event = {
  id: 'e1',
  slug: 'pitbull-classic',
  title: 'Pitbull Classic',
  starts_at: '2026-12-12T12:00:00Z',
  ends_at: '2026-12-13T23:00:00Z',
  venue: 'Club X',
}
const athlete = { id: 'a1', full_name: 'Martina  Gómez Paz', document_id: '40.111.222' }
const registration = { id: 'r1', status: 'confirmada', division: 'Open', category: '-63 kg' }

describe('código de verificación', () => {
  it('80 bits en Crockford base32: 16 caracteres sin I, L, O ni U', () => {
    const code = generateVerificationCode()
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{16}$/)
    expect(new Set(Array.from({ length: 200 }, () => generateVerificationCode())).size).toBe(200)
  })

  it('normaliza lo tipeado o leído del papel', () => {
    const code = generateVerificationCode(Buffer.alloc(10, 0xab))
    expect(normalizeVerificationCode(formatVerificationCode(code).toLowerCase())).toBe(code)
    expect(normalizeVerificationCode('0000 0000 0000 000O')).toBe('0000000000000000')
    expect(normalizeVerificationCode('ILIL-0000-0000-0000')).toBe('1111000000000000')
    expect(normalizeVerificationCode('UUUU-0000-0000-0000')).toBeNull()
    expect(normalizeVerificationCode('corto')).toBeNull()
    expect(normalizeVerificationCode('A'.repeat(200))).toBeNull()
    expect(normalizeVerificationCode("1' or 1=1--")).toBeNull()
  })
})

describe('datos personales', () => {
  it('la verificación pública recorta el apellido y el documento', () => {
    expect(maskHolderName('Martina  Gómez Paz')).toBe('Martina G. P.')
    expect(maskHolderName('')).toBe('')
    expect(documentSuffix('40.111.222')).toBe('222')
    expect(documentSuffix('12')).toBe('')
  })
})

describe('eventDocumentEligibility', () => {
  const before = new Date('2026-12-12T15:00:00Z')
  const after = new Date('2026-12-14T15:00:00Z')

  it('inscripción confirmada → solo certificado de inscripción', () => {
    const result = eventDocumentEligibility({ registration, event, checkIn: null, now: before })
    expect(result.registration_certificate.ok).toBe(true)
    expect(result.accreditation_certificate).toEqual({ ok: false, reason: 'not_accredited' })
    expect(result.participation_certificate).toEqual({ ok: false, reason: 'not_accredited' })
  })

  it('con ingreso → acreditación; participación recién al terminar el evento', () => {
    const checkIn = { scanned_at: '2026-12-12T13:00:00Z' }
    const during = eventDocumentEligibility({ registration, event, checkIn, now: before })
    expect(during.accreditation_certificate.ok).toBe(true)
    expect(during.participation_certificate).toEqual({ ok: false, reason: 'event_not_ended' })
    expect(eventDocumentEligibility({ registration, event, checkIn, now: after }).participation_certificate.ok).toBe(true)
  })

  it('una entrada válida no habilita: sin confirmar no hay ningún documento', () => {
    for (const status of ['pendiente_pago', 'pagada', 'observada', 'cancelada']) {
      const result = eventDocumentEligibility({
        registration: { ...registration, status },
        event,
        checkIn: { scanned_at: '2026-12-12T13:00:00Z' },
        now: after,
      })
      expect(Object.values(result).every((entry) => !entry.ok)).toBe(true)
    }
  })
})

function issued(kind = 'registration_certificate', overrides = {}) {
  const snapshot = buildEventDocumentSnapshot({ kind, event, registration, athlete, checkIn: null })
  return {
    ...prepareOfficialDocument({
      signer,
      kind,
      subjectKey: `registration:r1:${kind}`,
      eventId: 'e1',
      registrationId: 'r1',
      athleteId: 'a1',
      snapshot,
      issuedBy: 'athlete:a1',
    }),
    serial: 42,
    revoked_at: null,
    superseded_by: null,
    ...overrides,
  }
}

describe('documento firmado', () => {
  it('lo guardado verifica, y un snapshot editado en la base no', () => {
    const document = issued()
    expect(verifyStoredDocument(signer, document).ok).toBe(true)
    const tampered = {
      ...document,
      snapshot: { ...document.snapshot, registration: { ...document.snapshot.registration, category: '-84 kg' } },
    }
    expect(verifyStoredDocument(signer, tampered)).toEqual({ ok: false, reason: 'content_mismatch' })
    expect(verifyStoredDocument(signer, { ...document, kind: 'participation_certificate' }).ok).toBe(false)
    expect(verifyStoredDocument(signer, { ...document, signed_token: 'x' }).ok).toBe(false)
  })

  it('el snapshot no lleva DNI completo ni ids de la persona', () => {
    const document = issued()
    const text = JSON.stringify(document.snapshot)
    expect(text).not.toContain('40.111.222')
    expect(text).not.toContain('40111222')
    expect(document.snapshot.holder).toEqual({ fullName: 'Martina  Gómez Paz', documentSuffix: '222' })
  })
})

describe('publicVerificationView', () => {
  const ok = { ok: true }

  it('válido: muestra lo mínimo y nada personal de más', () => {
    const view = publicVerificationView({ document: issued(), signature: ok, subjectState: 'unchanged' })
    expect(view.status).toBe('valid')
    expect(view.serial).toBe('000042')
    expect(view.holder).toEqual({ name: 'Martina G. P.' })
    const text = JSON.stringify(view)
    expect(text).not.toContain('Gómez')
    expect(text).not.toContain('222')
    expect(text).not.toContain('a1')
    expect(view.signature).toEqual({ valid: true, reason: null })
  })

  it('distingue revocado, reemplazado, firma inválida y origen cambiado', () => {
    expect(
      publicVerificationView({
        document: issued(undefined, { revoked_at: '2026-12-12T00:00:00Z', revoked_reason: 'Error de carga' }),
        signature: ok,
        subjectState: 'unchanged',
      }),
    ).toMatchObject({ status: 'revoked', revokedReason: 'Error de carga' })
    expect(
      publicVerificationView({
        document: issued(undefined, { revoked_at: '2026-12-12T00:00:00Z', superseded_by: 'x' }),
        signature: ok,
        subjectState: 'unchanged',
      }),
    ).toMatchObject({ status: 'superseded', revokedReason: null })
    expect(
      publicVerificationView({ document: issued(), signature: { ok: false, reason: 'bad_signature' }, subjectState: 'unchanged' }).status,
    ).toBe('signature_invalid')
    expect(publicVerificationView({ document: issued(), signature: ok, subjectState: 'changed' }).status).toBe(
      'subject_changed',
    )
  })
})

describe('currentSubjectState', () => {
  it('inscripción cancelada después de emitir → changed', () => {
    expect(currentSubjectState({ kind: 'registration_certificate', registration: { status: 'cancelada' } })).toBe('changed')
    expect(currentSubjectState({ kind: 'registration_certificate', registration: null })).toBe('missing')
  })

  it('afiliación vencida → expired', () => {
    expect(
      currentSubjectState({
        kind: 'membership_certificate',
        membership: { status: 'activa', expiration_date: '2026-01-31' },
        now: new Date('2026-12-06T12:00:00Z'),
      }),
    ).toBe('expired')
  })
})

describe('listado de contingencia', () => {
  it('partición válida o null', () => {
    expect(normalizeListPartition(undefined)).toMatchObject({ key: 'all', label: 'A-Z' })
    expect(normalizeListPartition({ from: 'a', to: 'm' })).toMatchObject({ key: 'A-M' })
    expect(normalizeListPartition({ from: 'N', to: 'C' })).toBeNull()
    expect(normalizeListPartition({ from: 'Ñ', to: 'Z' })).toBeNull()
  })

  it('referencia estable para cruzar con la planilla en papel', () => {
    expect(contingencyListReference({ eventSlug: 'pitbull-classic', partitionKey: 'all', version: 3 })).toBe(
      'LST-PITBULL-CLASSIC-AZ-v3',
    )
    expect(contingencyListReference({ eventSlug: 'pitbull-classic', partitionKey: 'A-M', version: 1 })).toBe(
      'LST-PITBULL-CLASSIC-AM-v1',
    )
  })
})
