import { expect, within } from 'storybook/test'
import VerifyDocumentPage from './VerifyDocumentPage.jsx'

/**
 * Verificación pública de documentos. El endpoint se intercepta a nivel
 * `fetch` para recorrer el camino real de la pantalla.
 */

export default {
  title: 'Documentos/Verificación pública',
  component: VerifyDocumentPage,
  parameters: { layout: 'fullscreen' },
}

function mockVerify(status, body) {
  const original = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = String(typeof input === 'string' ? input : (input?.url ?? ''))
    if (url.includes('/api/documents/verify/')) {
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return original(input, init)
  }
  return () => {
    globalThis.fetch = original
  }
}

const valid = {
  status: 'valid',
  kind: 'participation_certificate',
  serial: '000042',
  version: 1,
  verificationCode: 'K7QM-4XRT-9BVN-2HCW',
  issuedAt: '2026-12-13T21:40:00.000Z',
  keyId: '2026-12',
  signature: { valid: true, reason: null },
  revokedAt: null,
  revokedReason: null,
  event: {
    title: 'Pitbull Classic 2026',
    startsAt: '2026-12-12T12:00:00.000Z',
    endsAt: '2026-12-13T23:00:00.000Z',
    venue: 'Club Atlético Platense',
  },
  holder: { name: 'Martina G. P.' },
  registration: { division: 'Open', category: 'Raw −63 kg' },
  accreditation: { firstCheckInAt: '2026-12-12T11:05:00.000Z' },
  membership: null,
  list: null,
}

export const Valido = {
  args: { code: 'K7QM4XRT9BVN2HCW' },
  beforeEach: () => mockVerify(200, valid),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('heading', { name: 'Documento auténtico y vigente' })).toBeVisible()
    await expect(canvas.getByText('Martina G. P.')).toBeVisible()
  },
}

export const Revocado = {
  args: { code: 'K7QM4XRT9BVN2HCW' },
  beforeEach: () =>
    mockVerify(200, {
      ...valid,
      status: 'revoked',
      revokedAt: '2026-12-14T10:00:00.000Z',
      revokedReason: 'Emitido por error',
    }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('heading', { name: 'Documento revocado' })).toBeVisible()
    await expect(canvas.getByText(/Motivo: Emitido por error/)).toBeVisible()
  },
}

export const EstadoCambiado = {
  args: { code: 'K7QM4XRT9BVN2HCW' },
  beforeEach: () =>
    mockVerify(200, { ...valid, kind: 'registration_certificate', status: 'subject_changed', accreditation: null }),
}

export const NoEncontrado = {
  args: { code: 'ZZZZZZZZZZZZZZZZ' },
  beforeEach: () => mockVerify(404, { status: 'not_found' }),
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByRole('heading', { name: 'No encontramos ese código' }),
    ).toBeVisible()
  },
}

export const SinConexion = {
  args: { code: 'K7QM4XRT9BVN2HCW' },
  beforeEach: () => mockVerify(500, { error: 'Error interno' }),
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByRole('heading', { name: 'No pudimos consultar ahora' }),
    ).toBeVisible()
  },
}

export const SinCodigo = {
  args: { code: '' },
}
