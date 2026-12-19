import { describe, expect, it } from 'vitest'
import { publicVerifiedTicket } from '../server/routes/tickets.js'

describe('proyección pública de verify de entrada', () => {
  it('deja el veredicto y el nombre, y saca el código de puerta y el juego de QRs', () => {
    const projected = publicVerifiedTicket({
      ticket: {
        id: 't1',
        qr_token: 'qr-1',
        gate_code: 'K4M-7QP',
        attendee_name: 'Camila Rearte',
        status: 'pagada',
      },
      event: { slug: 'pitbull-classic-2026' },
      checkIn: null,
      bundle: { size: 2 },
    })

    expect(projected.ticket.attendee_name).toBe('Camila Rearte')
    expect(projected.ticket.qr_token).toBe('qr-1')
    expect(projected.ticket).not.toHaveProperty('gate_code')
    expect(projected).not.toHaveProperty('bundle')
  })
})
