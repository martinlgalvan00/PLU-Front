import { describe, expect, it } from 'vitest'
import { presentTicket } from '../server/modules/ticketing/accountTickets.js'

/**
 * La puerta decide con el modo vigente del tipo; la billetera tiene que leer
 * lo mismo aunque la entrada se haya vendido con otro modo (foto vieja).
 */
describe('billetera: modo de vigencia del tipo, no la foto de la venta', () => {
  const base = {
    id: 't-1',
    status: 'pagada',
    qr_token: 'qr-1',
    gate_code: 'K7M-2QD',
    // Foto de la venta: el tipo era de dos jornadas.
    qr_validity_mode: 'event_days',
    valid_from: '2026-12-12T00:00:00-03:00',
    valid_until: '2026-12-14T00:00:00-03:00',
    // Ingresó el sábado; la base trabó el día (escribe también la foto).
    access_activated_at: '2026-12-12T10:00:00-03:00',
    checked_in_at: '2026-12-12T10:00:00-03:00',
  }
  const sunday = new Date('2026-12-13T14:00:00-03:00')

  it('con el tipo pasado a 1 día, el domingo la entrada usada el sábado sale vencida y sin QR', () => {
    const presented = presentTicket(
      { ...base, ticket_types: { name: 'PÚBLICO GENERAL 1 DÍA', qr_validity_mode: 'first_entry_day' } },
      true,
      0,
      sunday,
      [],
    )
    expect(presented.qr_validity_mode).toBe('first_entry_day')
    expect(presented.credential_state).toBe('expired')
    expect(presented.qr_token).toBeNull()
  })

  it('sin el modo del tipo en la lectura, conserva la foto', () => {
    const presented = presentTicket({ ...base, ticket_types: { name: 'X' } }, true, 0, sunday, [])
    expect(presented.qr_validity_mode).toBe('event_days')
  })
})
