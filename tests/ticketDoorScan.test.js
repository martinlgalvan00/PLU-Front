import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveTicketScan } from '../src/services/checkinScanService.js'

const QR_TOKEN = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'

vi.mock('../src/lib/api.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    apiGet: vi.fn(),
    apiPost: vi.fn(),
  }
})

const { apiGet, apiPost } = await import('../src/lib/api.js')

beforeEach(() => {
  apiGet.mockReset()
  apiPost.mockReset()
})

describe('escaneo de puerta con código dictado', () => {
  it('canjea el XXX-XXX contra el mismo token que el QR', async () => {
    apiPost.mockImplementation(async (path) => {
      if (path === '/api/tickets/door-code') return { qrToken: QR_TOKEN }
      throw new Error(`apiPost inesperado: ${path}`)
    })
    apiGet.mockImplementation(async () => ({
      ticket: {
        ticket: {
          id: 't1',
          ticket_code: 'TCK-00000001',
          qr_token: QR_TOKEN,
          gate_code: 'K4M-7QP',
          attendee_name: 'Ana',
          status: 'pagada',
          credential_scopes: ['gate_tickets'],
        },
        event: null,
        checkIn: null,
      },
    }))

    const spoken = await resolveTicketScan('k4m 7qp')
    const scanned = await resolveTicketScan(QR_TOKEN)

    expect(apiPost).toHaveBeenCalledWith('/api/tickets/door-code', { code: 'K4M-7QP' })
    expect(apiGet).toHaveBeenCalledWith(`/api/tickets/verify/${QR_TOKEN}`)
    expect(spoken.qrToken).toBe(QR_TOKEN)
    expect(scanned.qrToken).toBe(QR_TOKEN)
    expect(spoken.outcome).toBe('ready')
    expect(spoken.ticket.gateCode).toBe('K4M-7QP')
    expect(apiPost).toHaveBeenCalledTimes(1)
  })

  it('con sesión de puerta resuelve código y token en una sola llamada', async () => {
    apiPost.mockImplementation(async (path) => {
      if (path !== '/api/tickets/checkin/preview') throw new Error(`apiPost inesperado: ${path}`)
      return {
        ticket: {
          ticket: {
            id: 't1',
            ticket_code: 'TCK-00000001',
            qr_token: QR_TOKEN,
            gate_code: 'K4M-7QP',
            attendee_name: 'Ana',
            status: 'pagada',
            credential_scopes: ['gate_tickets'],
          },
          event: null,
          checkIn: null,
        },
      }
    })

    const staffContext = { staff: true, defaultEventSlug: 'pitbull' }
    const spoken = await resolveTicketScan('k4m 7qp', staffContext)
    const scanned = await resolveTicketScan(QR_TOKEN, staffContext)

    expect(apiGet).not.toHaveBeenCalled()
    expect(apiPost).toHaveBeenCalledTimes(2)
    expect(apiPost).toHaveBeenCalledWith('/api/tickets/checkin/preview', { code: 'k4m 7qp', eventSlug: 'pitbull' }, {})
    expect(apiPost).toHaveBeenCalledWith('/api/tickets/checkin/preview', { code: QR_TOKEN, eventSlug: 'pitbull' }, {})
    expect(spoken.qrToken).toBe(QR_TOKEN)
    expect(scanned.outcome).toBe('ready')
    expect(spoken.ticket.gateCode).toBe('K4M-7QP')
  })
})

describe('12/12: el panel en la puerta general con el QR de ENTRENADOR', () => {
  it('con su Espectador en la lista, queda habilitado y avisa con qué credencial entra', async () => {
    apiPost.mockResolvedValue({
      ticket: {
        ticket: {
          id: 'coach',
          ticket_code: 'TCK-00000002',
          qr_token: QR_TOKEN,
          attendee_name: 'Ana',
          status: 'pagada',
          bundle_id: 'b-1',
          ticket_type_id: 'tt',
          credential_label: 'ENTRENADOR',
          credential_scopes: ['athletes_coaches'],
        },
        event: null,
        checkIn: null,
      },
    })
    const spec = { id: 'tkt-spec', bundleId: 'b-1', ticketTypeId: 'tt', credentialLabel: 'Espectador', credentialScopes: ['gate_tickets'], status: 'pagada' }
    const gateSiblingFor = vi.fn((row) => (row.bundleId === 'b-1' ? spec : null))
    const result = await resolveTicketScan(QR_TOKEN, {
      staff: true,
      defaultEventSlug: 'pitbull',
      zoneScope: 'gate_tickets',
      gateSiblingFor,
    })
    expect(result.outcome).toBe('ready')
    expect(result.canCheckIn).toBe(true)
    expect(result.admitVia).toEqual({ credentialLabel: 'Espectador', scannedLabel: 'ENTRENADOR' })
  })
})
