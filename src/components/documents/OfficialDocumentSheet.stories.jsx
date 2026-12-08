import { expect, within } from 'storybook/test'
import OfficialDocumentSheet from './OfficialDocumentSheet.jsx'

/**
 * Hoja de documento oficial: certificado firmado con sello, guilloché,
 * microtexto y QR de verificación. Es un papel: igual en tema claro y oscuro.
 */

export default {
  title: 'Documentos/Hoja oficial',
  component: OfficialDocumentSheet,
  parameters: { layout: 'padded' },
}

const base = {
  id: 'doc-1',
  serial: '000042',
  version: 1,
  verificationCode: 'K7QM-4XRT-9BVN-2HCW',
  verifyUrl: 'https://plu.example/verificar/K7QM4XRT9BVN2HCW',
  issuedAt: '2026-12-13T21:40:00.000Z',
  keyId: '2026-12',
  revokedAt: null,
  superseded: false,
}

const event = {
  slug: 'pitbull-classic-2026',
  title: 'Pitbull Classic 2026',
  startsAt: '2026-12-12T12:00:00.000Z',
  endsAt: '2026-12-13T23:00:00.000Z',
  venue: 'Club Atlético Platense',
  location: 'Vicente López, Buenos Aires',
}

export const CertificadoDeParticipacion = {
  args: {
    headingId: 'doc-participation',
    document: {
      ...base,
      kind: 'participation_certificate',
      snapshot: {
        event,
        holder: { fullName: 'Martina Gómez Paz', documentSuffix: '222' },
        registration: { division: 'Open', category: 'Raw −63 kg', statusAtIssue: 'confirmada' },
        accreditation: { firstCheckInAt: '2026-12-12T11:05:00.000Z', gate: 'Puerta 1' },
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('heading', { name: 'Certificado de participación' })).toBeVisible()
    await expect(canvas.getByText('K7QM-4XRT-9BVN-2HCW')).toBeVisible()
    await expect(canvas.getByText(/ni autoriza el ingreso/i)).toBeVisible()
  },
}

export const CertificadoDeInscripcion = {
  args: {
    headingId: 'doc-registration',
    document: {
      ...base,
      kind: 'registration_certificate',
      serial: '000017',
      snapshot: {
        event,
        holder: { fullName: 'Juan Ignacio de la Fuente', documentSuffix: '908' },
        registration: { division: 'Junior', category: 'Equipped −93 kg', statusAtIssue: 'confirmada' },
      },
    },
  },
}

export const ConstanciaDeAfiliacion = {
  args: {
    headingId: 'doc-membership',
    document: {
      ...base,
      kind: 'membership_certificate',
      serial: '000108',
      snapshot: {
        holder: { fullName: 'Ana Torres', documentSuffix: '111' },
        membership: { memberCode: 'PLU-ARG-2026-014', startDate: '2026-01-01', expirationDate: '2026-12-31' },
      },
    },
  },
}

export const Revocado = {
  args: {
    headingId: 'doc-revoked',
    document: {
      ...CertificadoDeInscripcion.args.document,
      revokedAt: '2026-12-11T10:00:00.000Z',
      revokedReason: 'Inscripción cargada por error',
    },
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('note')).toHaveTextContent('Revocado')
  },
}
