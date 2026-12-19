import { describe, expect, it } from 'vitest'
import {
  admitBlockReason,
  applyTicketZoneOutcome,
  buildTicketRow,
  canAdmitCheckinRow,
  findBundleGateSibling,
} from '../src/services/checkinScanService.js'

function ticketResult(scopes, outcome = 'ready') {
  return {
    kind: 'ticket',
    outcome,
    canCheckIn: outcome === 'ready',
    status: outcome === 'ready' ? 'pagada' : 'pendiente_pago',
    row: { credentialScopes: scopes, type: 'espectador', status: 'pagada' },
    ticket: { credentialScopes: scopes },
  }
}

describe('el escaneo aplica la zona antes de marcar ingreso', () => {
  it('un espectador en calentamiento no queda habilitado', () => {
    const result = applyTicketZoneOutcome(ticketResult(['gate_tickets']), 'athletes_coaches')
    expect(result.outcome).toBe('wrong_zone')
    expect(result.canCheckIn).toBe(false)
  })

  it('un entrenador en la puerta no queda habilitado', () => {
    const result = applyTicketZoneOutcome(ticketResult(['athletes_coaches']), 'gate_tickets')
    expect(result.outcome).toBe('wrong_zone')
    expect(result.canCheckIn).toBe(false)
  })

  it('no pisa un impago ni un ya usado', () => {
    expect(
      applyTicketZoneOutcome(ticketResult(['gate_tickets'], 'not_ready'), 'athletes_coaches')
        .outcome,
    ).toBe('not_ready')
    expect(
      applyTicketZoneOutcome(
        { ...ticketResult(['gate_tickets'], 'already_used'), canCheckIn: false },
        'athletes_coaches',
      ).outcome,
    ).toBe('already_used')
  })

  it('sin zona el escaneo sigue igual que antes', () => {
    const result = applyTicketZoneOutcome(ticketResult(['athletes_coaches']), null)
    expect(result.outcome).toBe('ready')
    expect(result.canCheckIn).toBe(true)
  })
})

describe('la lista no deja marcar ingreso fuera de zona', () => {
  const paidSpectator = {
    type: 'espectador',
    status: 'pagada',
    credentialScopes: ['gate_tickets'],
  }

  it('en calentamiento deshabilita la tribuna y deja pasar al entrenador', () => {
    expect(
      canAdmitCheckinRow(paidSpectator, { canCheckIn: true, zoneScope: 'athletes_coaches' }),
    ).toBe(false)
    expect(
      canAdmitCheckinRow(
        { ...paidSpectator, credentialScopes: ['athletes_coaches'] },
        { canCheckIn: true, zoneScope: 'athletes_coaches' },
      ),
    ).toBe(true)
  })

  it('un atleta pagado sigue pudiendo ingresar aunque el puesto filtre tickets', () => {
    expect(
      canAdmitCheckinRow(
        { type: 'atleta', status: 'pagada' },
        { canCheckIn: true, zoneScope: 'athletes_coaches' },
      ),
    ).toBe(true)
  })

  it('una entrada vencida no puede ingresar aunque esté pagada y sea de la zona', () => {
    expect(
      canAdmitCheckinRow(
        {
          ...paidSpectator,
          validFrom: '2000-01-01T03:00:00.000Z',
          validUntil: '2000-01-02T03:00:00.000Z',
        },
        { canCheckIn: true, zoneScope: 'gate_tickets' },
      ),
    ).toBe(false)
  })
})

describe('12/12: el ENTRENADOR entra por la general con su Espectador', () => {
  const coach = {
    id: 'tkt-coach',
    type: 'espectador',
    status: 'pagada',
    bundleId: 'b-1',
    ticketTypeId: 'tt',
    credentialLabel: 'ENTRENADOR',
    credentialScopes: ['athletes_coaches'],
  }
  const spec = { ...coach, id: 'tkt-spec', credentialLabel: 'Espectador', credentialScopes: ['gate_tickets'] }
  const otherBundle = { ...spec, id: 'tkt-other', bundleId: 'b-2' }
  const otherType = { ...spec, id: 'tkt-type', ticketTypeId: 'tt-2' }
  const rows = [coach, spec, otherBundle, otherType]

  it('la fila de entrada lleva el juego y el tipo', () => {
    const row = buildTicketRow({ id: 'x', bundleId: 'b-1', ticketTypeId: 'tt', status: 'pagada' })
    expect(row.bundleId).toBe('b-1')
    expect(row.ticketTypeId).toBe('tt')
  })

  it('encuentra al Espectador del mismo juego y tipo', () => {
    expect(findBundleGateSibling(rows, coach)).toBe(spec)
    expect(findBundleGateSibling([coach, otherBundle, otherType], coach)).toBeNull()
    expect(findBundleGateSibling(rows, { ...coach, bundleId: null })).toBeNull()
  })

  it('la lista deja registrar al ENTRENADOR en la general si su Espectador está libre', () => {
    expect(admitBlockReason(coach, { canCheckIn: true, zoneScope: 'gate_tickets', gateSibling: spec })).toBeNull()
  })

  it('con el Espectador ya usado dice que ya ingresó', () => {
    const used = { ...spec, status: 'usada', checkedInAt: '2026-12-12T10:00:00Z' }
    expect(admitBlockReason(coach, { canCheckIn: true, zoneScope: 'gate_tickets', gateSibling: used })).toBe('used')
  })

  it('sin hermana o en otra zona, igual que siempre', () => {
    expect(admitBlockReason(coach, { canCheckIn: true, zoneScope: 'gate_tickets' })).toBe('zone')
    expect(admitBlockReason(spec, { canCheckIn: true, zoneScope: 'athletes_coaches', gateSibling: spec })).toBe('zone')
  })

  it('el escaneo con hermana sigue habilitado y avisa con qué credencial entra', () => {
    const resolved = { kind: 'ticket', outcome: 'ready', canCheckIn: true, row: coach, ticket: {} }
    const result = applyTicketZoneOutcome(resolved, 'gate_tickets', { gateSibling: spec })
    expect(result.outcome).toBe('ready')
    expect(result.canCheckIn).toBe(true)
    expect(result.admitVia).toEqual({ credentialLabel: 'Espectador', scannedLabel: 'ENTRENADOR' })
  })
})

describe('12/12: el escaneo del panel con el Espectador ya usado', () => {
  it('si su Espectador ya entró, el ENTRENADOR en la general ya ingresó', () => {
    const coach = { credentialLabel: 'ENTRENADOR', credentialScopes: ['athletes_coaches'] }
    const used = { credentialLabel: 'Espectador', credentialScopes: ['gate_tickets'], status: 'usada', checkedInAt: '2026-12-12T10:00:00Z' }
    const resolved = { kind: 'ticket', outcome: 'ready', canCheckIn: true, row: coach, ticket: {} }
    const result = applyTicketZoneOutcome(resolved, 'gate_tickets', { gateSibling: used })
    expect(result.outcome).toBe('already_used')
    expect(result.canCheckIn).toBe(false)
    expect(result.usedBy).toBe('bundle_sibling')
  })
})

describe('12/12: el ENTRENADOR que ya pasó por la entrada en calor (revisión I2)', () => {
  const coachUsed = {
    id: 'tkt-coach',
    type: 'espectador',
    status: 'usada',
    checkedInAt: '2026-12-12T09:00:00Z',
    bundleId: 'b-1',
    ticketTypeId: 'tt',
    credentialLabel: 'ENTRENADOR',
    credentialScopes: ['athletes_coaches'],
  }
  const spec = { ...coachUsed, id: 'tkt-spec', status: 'pagada', checkedInAt: null, credentialLabel: 'Espectador', credentialScopes: ['gate_tickets'] }

  it('la lista igual lo deja registrar en la general: decide su Espectador', () => {
    expect(admitBlockReason(coachUsed, { canCheckIn: true, zoneScope: 'gate_tickets', gateSibling: spec })).toBeNull()
  })

  it('la vigencia que cuenta es la del Espectador', () => {
    const notYet = { ...spec, validFrom: '2099-01-01T03:00:00.000Z', validUntil: '2099-01-02T03:00:00.000Z' }
    expect(admitBlockReason(coachUsed, { canCheckIn: true, zoneScope: 'gate_tickets', gateSibling: notYet })).toBe('not_yet')
  })

  it('el escaneo del panel lo habilita con su Espectador', () => {
    const resolved = { kind: 'ticket', outcome: 'already_used', canCheckIn: false, status: 'usada', row: coachUsed, ticket: {} }
    const result = applyTicketZoneOutcome(resolved, 'gate_tickets', { gateSibling: spec })
    expect(result.outcome).toBe('ready')
    expect(result.canCheckIn).toBe(true)
    expect(result.admitVia).toEqual({ credentialLabel: 'Espectador', scannedLabel: 'ENTRENADOR' })
  })

  it('en la entrada en calor su ingreso de hoy sigue siendo "ya usado"', () => {
    const resolved = { kind: 'ticket', outcome: 'already_used', canCheckIn: false, status: 'usada', row: coachUsed, ticket: {} }
    expect(applyTicketZoneOutcome(resolved, 'athletes_coaches', { gateSibling: spec }).outcome).toBe('already_used')
  })
})
