import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/lib/api.js'

/**
 * La mesa recibe un XXX-XXX dictado. Casi siempre es de una entrada y va en un
 * solo viaje; si no es de ninguna, puede ser el código del atleta
 * (20280112100000) y sigue como si hubiera escaneado su QR.
 */

const ticketApi = vi.hoisted(() => ({
  previewTicketScan: vi.fn(),
  resolveAthleteGateCode: vi.fn(),
  resolveTicketGateCode: vi.fn(),
  verifyTicketByQrToken: vi.fn(),
  mapApiTicket: vi.fn((value) => value),
}))
vi.mock('../src/services/ticketApi.js', () => ticketApi)

const athleteApi = vi.hoisted(() => ({
  getMembershipByCodeOrToken: vi.fn(),
  getStaffMembershipCredential: vi.fn(),
}))
vi.mock('../src/services/athleteApi.js', () => athleteApi)

const { resolveCredentialScan } = await import('../src/services/checkinScanService.js')

const ATHLETE_TOKEN = 'd4444444-4444-4444-8444-444444444444'
const doorParsed = { code: 'KPR-7XM', eventSlug: null, type: 'ticket', door: true }
const ctx = { defaultEventSlug: 'torneo-a', staff: true }

afterEach(() => vi.clearAllMocks())

describe('mesa: código dictado del atleta', () => {
  it('si no es de una entrada, pide el token del atleta y lo resuelve como su QR', async () => {
    ticketApi.previewTicketScan.mockRejectedValue(new ApiError('no', { status: 404 }))
    ticketApi.resolveAthleteGateCode.mockResolvedValue(ATHLETE_TOKEN)
    athleteApi.getStaffMembershipCredential.mockResolvedValue({ athlete: null })

    await resolveCredentialScan(doorParsed, ctx)

    expect(ticketApi.resolveAthleteGateCode).toHaveBeenCalledWith('KPR-7XM', 'torneo-a')
    expect(athleteApi.getStaffMembershipCredential.mock.calls[0][0]).toBe(ATHLETE_TOKEN)
    expect(athleteApi.getStaffMembershipCredential.mock.calls[0][1]).toBe('torneo-a')
  })

  it('si tampoco es de un atleta, queda "no encontrada" como antes', async () => {
    ticketApi.previewTicketScan.mockRejectedValue(new ApiError('no', { status: 404 }))
    ticketApi.resolveAthleteGateCode.mockRejectedValue(new ApiError('no', { status: 404 }))

    const result = await resolveCredentialScan(doorParsed, ctx)

    expect(result).toEqual({ kind: 'ticket', outcome: 'not_found' })
    expect(athleteApi.getStaffMembershipCredential).not.toHaveBeenCalled()
  })

  it('una entrada de tipo explícito (QR de entrada) nunca consulta atletas', async () => {
    ticketApi.previewTicketScan.mockRejectedValue(new ApiError('no', { status: 404 }))

    await resolveCredentialScan({ code: ATHLETE_TOKEN, eventSlug: null, type: 'ticket' }, ctx)

    expect(ticketApi.resolveAthleteGateCode).not.toHaveBeenCalled()
  })
})
