import { describe, expect, it } from 'vitest'
import {
  affiliatesRosterFileName,
  buildAffiliatesRosterPdf,
  describeActiveAffiliateFilters,
  prepareAffiliateRosterRows,
  resolveAffiliateOperationalStatus,
} from '../shared/affiliatesPdf.js'

const TODAY = new Date('2026-12-21T15:00:00Z')

function sampleRow(overrides = {}) {
  return {
    id: 'm-1',
    athleteId: 'a-1',
    year: 2026,
    status: 'activa',
    startDate: '2026-08-01',
    expirationDate: '2027-08-01',
    memberCode: 'PLU-ARG-2026-000001',
    hasTournamentRegistration: false,
    athlete: {
      id: 'a-1',
      fullName: 'Belén Giménez',
      documentId: '40111222',
      email: 'belen@example.com',
      phone: '+5491122334455',
      gym: 'Pitbull Barbell Club',
      division: 'Open',
      category: 'Raw',
    },
    ...overrides,
  }
}

describe('shared/affiliatesPdf', () => {
  it('calcula estados operativos usando la fecha calendario de Argentina', () => {
    expect(
      resolveAffiliateOperationalStatus(
        { status: 'activa', startDate: '2026-01-01', expirationDate: '2027-06-01' },
        TODAY,
      ),
    ).toEqual({ lifecycle: 'current', operationalStatus: 'activa', expiringSoon: false })

    expect(
      resolveAffiliateOperationalStatus(
        { status: 'activa', startDate: '2026-01-01', expirationDate: '2027-01-05' },
        TODAY,
      ),
    ).toEqual({ lifecycle: 'expiring', operationalStatus: 'activa', expiringSoon: true })

    expect(
      resolveAffiliateOperationalStatus(
        { status: 'activa', startDate: '2027-01-01', expirationDate: '2028-01-01' },
        TODAY,
      ),
    ).toEqual({ lifecycle: 'scheduled', operationalStatus: 'programada', expiringSoon: false })

    expect(
      resolveAffiliateOperationalStatus(
        { status: 'activa', startDate: '2025-01-01', expirationDate: '2026-12-20' },
        TODAY,
      ),
    ).toEqual({ lifecycle: 'expired', operationalStatus: 'vencida', expiringSoon: false })

    expect(
      resolveAffiliateOperationalStatus({ status: 'pendiente_pago' }, TODAY).operationalStatus,
    ).toBe('pendiente_pago')

    expect(
      resolveAffiliateOperationalStatus({ status: 'cancelada' }, TODAY).operationalStatus,
    ).toBe('cancelada')
  })

  it('ordena alfabéticamente A-Z, resume conteos y respeta todos los filtros del panel', () => {
    const dataset = [
      sampleRow({
        id: 'm-2',
        memberCode: 'PLU-ARG-2026-000002',
        status: 'activa',
        expirationDate: '2027-01-05',
        hasTournamentRegistration: true,
        athlete: {
          fullName: 'Zoe Peña',
          documentId: '38999000',
          email: 'zoe@example.com',
          phone: '1155550000',
          gym: 'Power House',
          division: 'Junior',
          category: 'Raw',
        },
      }),
      sampleRow({
        id: 'm-1',
        memberCode: 'PLU-ARG-2026-000001',
        status: 'cancelada',
        athlete: {
          fullName: 'Ana Torres',
          documentId: '30111222',
          email: 'ana@example.com',
          phone: '1144440000',
          gym: 'Pitbull Barbell Club',
          division: 'Open',
          category: 'Raw',
        },
      }),
    ]

    const all = prepareAffiliateRosterRows(dataset, { locale: 'es', today: TODAY })
    expect(all.rows.map((row) => row.athlete)).toEqual(['Ana Torres', 'Zoe Peña'])
    expect(all.rows.map((row) => row.order)).toEqual([1, 2])
    expect(all.summary).toMatchObject({
      total: 2,
      active: 1,
      expiringSoon: 1,
      cancelled: 1,
      inactive: 1,
    })

    const filtered = prepareAffiliateRosterRows(dataset, {
      locale: 'es',
      today: TODAY,
      filters: {
        query: 'pena',
        status: 'activa',
        expiring: 'soon',
        registeredToTournament: 'yes',
        gym: 'power house',
        division: 'junior',
      },
    })
    expect(filtered.rows).toHaveLength(1)
    expect(filtered.rows[0].athlete).toBe('Zoe Peña')
    expect(filtered.rows[0].status).toBe('Activa (por vencer)')
  })

  it('genera un PDF multipágina válido con texto seguro y sin fallar en listas vacías', () => {
    const many = Array.from({ length: 45 }, (_, index) =>
      sampleRow({
        id: `m-${index}`,
        memberCode: `PLU-ARG-2026-${String(index + 1).padStart(6, '0')}`,
        athlete: {
          fullName: `${String.fromCharCode(65 + (index % 26))} Atleta Peña ${index + 1}`,
          documentId: String(30000000 + index),
          email: `atleta.${index + 1}@example.com`,
          phone: `+549115555${String(index).padStart(4, '0')}`,
          gym: 'Pitbull Barbell Club',
          division: 'Open',
          category: 'Raw',
        },
      }),
    )

    const pdf = buildAffiliatesRosterPdf(many, {
      locale: 'es',
      generatedAt: TODAY,
      compress: false,
    })
    expect(pdf.getNumberOfPages()).toBeGreaterThan(1)
    const raw = pdf.output()
    expect(raw).toContain('Padr')
    expect(raw).toContain('PLU-ARG-2026-000001')

    const emptyPdf = buildAffiliatesRosterPdf([], {
      locale: 'es',
      generatedAt: TODAY,
      compress: false,
    })
    expect(emptyPdf.getNumberOfPages()).toBe(1)
  })

  it('arma nombre de archivo y descripción de filtros activos', () => {
    expect(affiliatesRosterFileName(TODAY)).toMatch(/^padron-afiliados-plu-20261221-\d{4}\.pdf$/)
    expect(affiliatesRosterFileName(TODAY, { filtered: true })).toMatch(
      /^padron-afiliados-plu-filtrado-20261221-\d{4}\.pdf$/,
    )
    expect(
      describeActiveAffiliateFilters({ status: 'activa', expiring: 'soon', gym: 'pitbull', gymLabel: 'Pitbull' }),
    ).toBe('Estado: Activa · Por vencer (30 d) · Gimnasio: Pitbull')
  })
})
