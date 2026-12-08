import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import QrCredentialSection from '../src/pages/profile/QrCredentialSection.jsx'

/**
 * El puesto de Seguridad sólo valida el XXX-XXX del atleta: el número de socio
 * lo deriva a la mesa ("member_code"). Sin código propio (en producción, sin
 * la migración 20280112100000) la credencial no puede decir "cantale este
 * código a seguridad": tiene que mandar a la mesa de acreditación.
 */

vi.mock('../src/lib/credentialQr.js', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, generateCredentialQr: vi.fn(async () => 'data:image/png;base64,qr') }
})
vi.mock('../src/lib/credentialMerge.js', () => ({ hasPlayedCredentialMerge: vi.fn(() => true) }))
vi.mock('../src/components/ui/CredentialCard.jsx', () => ({ default: () => <div /> }))
vi.mock('../src/components/ui/ShareStoryModal.jsx', () => ({ default: () => <div /> }))

afterEach(cleanup)

describe('código para dictar sin XXX-XXX propio', () => {
  it('con sólo número de socio, manda a la mesa y no a seguridad', async () => {
    render(
      <I18nProvider>
        <QrCredentialSection
          athlete={{ id: 'athlete-1', fullName: 'Ana Torres', credentialToken: 'credential-token-1' }}
          membership={{
            id: 'membership-1',
            status: 'activa',
            memberCode: 'PLU-ARG-2026-014',
            startDate: '2026-01-01',
            expirationDate: '2099-12-31',
          }}
          registrations={[
            {
              id: 'registration-1',
              status: 'confirmada',
              event: 'Pitbull Classic 2026',
              eventSlug: 'pitbull-classic-2026',
              requiresMembership: true,
            },
          ]}
          onNavigateSection={vi.fn()}
        />
      </I18nProvider>,
    )

    expect(
      (await screen.findAllByText(/dictá este número en la mesa de acreditación/)).length,
    ).toBeGreaterThan(0)
    expect(screen.queryByText(/cantale este código/)).toBeNull()
  })
})
