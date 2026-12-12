import { describe, expect, it } from 'vitest'
import {
  ZONE_SCOPES,
  buildZonePayload,
  buildZoneTeamSummary,
  canZoneScanCredential,
  createZoneForm,
  credentialOpensZone,
  formatZoneShift,
  getMemberInitials,
  getZoneScopeCredentials,
  groupSecurityTeamByZone,
  isValidZoneScope,
  zonesTicketsCanOpen,
  validateZoneForm,
} from '../src/services/securityZoneService.js'

/** `t` de fixture: devuelve la clave con las variables ya interpoladas. */
function t(key, vars = {}) {
  const suffix = Object.entries(vars)
    .map(([name, value]) => `${name}=${value}`)
    .join(',')
  return suffix ? `${key}(${suffix})` : key
}

const ZONES = [
  { id: 'z-gate', name: 'Puerta principal', scope: 'gate_tickets', sortOrder: 0 },
  { id: 'z-weighin', name: 'Pesaje', scope: 'athletes_only', sortOrder: 1 },
  { id: 'z-platform', name: 'Plataforma', scope: 'staff_only', sortOrder: 2 },
]

const USERS = [
  { id: 'u-1', name: 'Camila Vera', email: 'camila@segur.com', status: 'active', securityZoneId: 'z-gate' },
  { id: 'u-2', name: 'Sergio Barrios', email: 's.barrios@segur.com', status: 'invited', securityZoneId: 'z-gate' },
  { id: 'u-3', name: 'Tomás Aguirre', email: 't.aguirre@segur.com', status: 'active', securityZoneId: 'z-weighin' },
  { id: 'u-4', name: 'Nadia Rossi', email: 'nadia@segur.com', status: 'invited', securityZoneId: null },
]

describe('securityZoneService — alcance de escaneo', () => {
  /**
   * Antes la puerta era el único alcance que leía entradas. Dejó de serlo
   * cuando la entrada de entrenador pasó a emitir una credencial propia: esa
   * credencial es un `ticket` y tiene que poder leerse en la entrada en calor.
   * Pesaje y plataforma siguen sin leer entradas.
   */
  it('la puerta y la entrada en calor son las únicas que abren entradas', () => {
    expect(canZoneScanCredential('gate_tickets', 'ticket')).toBe(true)
    expect(canZoneScanCredential('athletes_coaches', 'ticket')).toBe(true)

    for (const scope of ZONE_SCOPES.filter(
      (value) => value !== 'gate_tickets' && value !== 'athletes_coaches',
    )) {
      expect(canZoneScanCredential(scope, 'ticket')).toBe(false)
    }
  })

  it('pesaje lee inscripciones pero no credenciales de afiliación', () => {
    expect(canZoneScanCredential('athletes_only', 'registration')).toBe(true)
    expect(canZoneScanCredential('athletes_only', 'membership')).toBe(false)
  })

  /** La decisión que cierra el agujero: la entrada en calor deja de aceptar
   *  afiliación, que era lo que hacía entrar a cualquier afiliado. */
  it('la entrada en calor deja de aceptar afiliación', () => {
    expect(canZoneScanCredential('athletes_coaches', 'membership')).toBe(false)
  })

  it('staff técnico no escanea nada: es control interno', () => {
    expect(getZoneScopeCredentials('staff_only')).toEqual([])
  })

  it('un alcance desconocido no habilita nada en lugar de fallar', () => {
    expect(isValidZoneScope('cualquier_cosa')).toBe(false)
    expect(getZoneScopeCredentials('cualquier_cosa')).toEqual([])
    expect(canZoneScanCredential(undefined, 'ticket')).toBe(false)
  })

  it('la credencial de entrenador no abre la puerta y la de tribuna no abre el calor', () => {
    expect(credentialOpensZone(['athletes_coaches'], 'gate_tickets')).toBe(false)
    expect(credentialOpensZone(['gate_tickets'], 'athletes_coaches')).toBe(false)
    expect(credentialOpensZone(['gate_tickets'], 'gate_tickets')).toBe(true)
    expect(credentialOpensZone(['athletes_coaches'], 'athletes_coaches')).toBe(true)
  })

  it('sin puesto no filtra, y una entrada sin scopes se lee como tribuna', () => {
    expect(credentialOpensZone(['athletes_coaches'], null)).toBe(true)
    expect(credentialOpensZone([], 'gate_tickets')).toBe(true)
    expect(credentialOpensZone(null, 'gate_tickets')).toBe(true)
    expect(credentialOpensZone([], 'athletes_coaches')).toBe(false)
  })
})

describe('securityZoneService — reparto del equipo', () => {
  it('agrupa por zona y deja aparte a quien no tiene puesto', () => {
    const grouped = groupSecurityTeamByZone(ZONES, USERS)

    expect(grouped.zones.map((zone) => zone.members.map((member) => member.id))).toEqual([
      ['u-1', 'u-2'],
      ['u-3'],
      [],
    ])
    expect(grouped.unassigned.map((member) => member.id)).toEqual(['u-4'])
  })

  it('cuenta activas por zona: una cuenta sin activar no cubre el puesto', () => {
    const grouped = groupSecurityTeamByZone(ZONES, USERS)

    expect(grouped.zones[0].members).toHaveLength(2)
    expect(grouped.zones[0].activeCount).toBe(1)
  })

  it('una cuenta asignada a una zona que ya no existe cae en sin asignar, no se pierde', () => {
    const grouped = groupSecurityTeamByZone(
      [ZONES[0]],
      [{ id: 'u-9', name: 'Huérfano', email: 'h@segur.com', status: 'active', securityZoneId: 'z-borrada' }],
    )

    expect(grouped.zones[0].members).toEqual([])
    expect(grouped.unassigned.map((member) => member.id)).toEqual(['u-9'])
  })

  it('resume el operativo incluyendo las zonas vacías', () => {
    const summary = buildZoneTeamSummary(groupSecurityTeamByZone(ZONES, USERS))

    expect(summary).toEqual({
      zoneCount: 3,
      memberCount: 4,
      activeCount: 2,
      unassignedCount: 1,
      emptyZoneCount: 1,
    })
  })
})

describe('securityZoneService — turno', () => {
  it('sin turno cargado dice que la zona cubre todo el evento', () => {
    expect(formatZoneShift({}, 'es', t)).toBe('admin.eventZones.shiftAllDay')
    expect(formatZoneShift(null, 'es', t)).toBe('admin.eventZones.shiftAllDay')
  })

  it('con inicio y fin el mismo día muestra el rango sin repetir el día', () => {
    const label = formatZoneShift(
      { shiftStart: '2026-03-14T11:00:00.000Z', shiftEnd: '2026-03-14T17:00:00.000Z' },
      'es',
      t,
    )

    expect(label).toContain('–')
    // El segundo extremo es solo hora: no vuelve a nombrar el día.
    expect(label.split('–')[1]).not.toMatch(/[a-z]{3}/i)
  })

  it('con un solo extremo lo dice como desde/hasta en vez de inventar el otro', () => {
    expect(formatZoneShift({ shiftStart: '2026-03-14T11:00:00.000Z' }, 'es', t)).toMatch(
      /^admin\.eventZones\.shiftFrom\(time=/,
    )
    expect(formatZoneShift({ shiftEnd: '2026-03-14T17:00:00.000Z' }, 'es', t)).toMatch(
      /^admin\.eventZones\.shiftUntil\(time=/,
    )
  })
})

describe('securityZoneService — formulario', () => {
  it('acepta una zona con nombre y alcance válidos', () => {
    expect(validateZoneForm({ name: 'Puerta', scope: 'gate_tickets' }).isValid).toBe(true)
  })

  it('rechaza nombre corto, alcance inválido y turno invertido', () => {
    expect(validateZoneForm({ name: 'P', scope: 'gate_tickets' }).errors.name).toBe('nameMin')
    expect(validateZoneForm({ name: 'x'.repeat(61), scope: 'gate_tickets' }).errors.name).toBe(
      'nameMax',
    )
    expect(validateZoneForm({ name: 'Puerta', scope: 'nope' }).errors.scope).toBe('scopeInvalid')
    expect(
      validateZoneForm({
        name: 'Puerta',
        scope: 'gate_tickets',
        shiftStart: '2026-03-14T14:00',
        shiftEnd: '2026-03-14T08:00',
      }).errors.shiftEnd,
    ).toBe('shiftOrder')
  })

  it('el payload normaliza el nombre y convierte turno vacío en null', () => {
    expect(buildZonePayload({ name: '  Pesaje  ', scope: 'athletes_only', shiftStart: '' })).toEqual({
      name: 'Pesaje',
      scope: 'athletes_only',
      shiftStart: null,
      shiftEnd: null,
    })
  })

  it('el turno viaja con zona horaria y editar y guardar no lo corre', () => {
    // El servidor corre en UTC: "09:00" a secas quedaba 09:00 UTC (06:00 en
    // Argentina) y cada edición lo corría 3 h más.
    const payload = buildZonePayload({
      name: 'Puerta',
      scope: 'gate_tickets',
      shiftStart: '2026-12-12T09:00',
      shiftEnd: '2026-12-12T18:30',
    })
    expect(payload.shiftStart).toBe(new Date('2026-12-12T09:00').toISOString())
    expect(payload.shiftStart.endsWith('Z')).toBe(true)
    const reopened = createZoneForm(payload)
    expect(reopened.shiftStart).toBe('2026-12-12T09:00')
    expect(reopened.shiftEnd).toBe('2026-12-12T18:30')
    expect(buildZonePayload(reopened)).toEqual(payload)
  })

    it('un alcance desconocido cae al de la puerta en lugar de guardarse roto', () => {
    expect(buildZonePayload({ name: 'Zona', scope: 'inventado' }).scope).toBe('gate_tickets')
  })

  it('el formulario de edición precarga la zona', () => {
    const form = createZoneForm({
      name: 'Pesaje',
      scope: 'athletes_only',
      shiftStart: '2026-03-14T10:00:00.000Z',
      shiftEnd: null,
    })

    expect(form.name).toBe('Pesaje')
    expect(form.scope).toBe('athletes_only')
    expect(form.shiftStart).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
    expect(form.shiftEnd).toBe('')
  })
})

describe('securityZoneService — iniciales', () => {
  it('usa nombre y apellido', () => {
    expect(getMemberInitials('Camila Vera')).toBe('CV')
  })

  it('sin apellido usa las dos primeras letras', () => {
    expect(getMemberInitials('Camila')).toBe('CA')
  })

  it('sin nombre cae al mail antes de mostrar un signo de pregunta', () => {
    expect(getMemberInitials('', 's.barrios@segur.com')).toBe('SB')
    expect(getMemberInitials('', '')).toBe('?')
  })
})

describe('zonesTicketsCanOpen', () => {
  /**
   * Es la lista que la comparación pública de entradas usa como filas. Sale de
   * SCOPE_CREDENTIALS y no de una constante aparte, así que no puede ofrecer
   * una zona que ninguna entrada habilite nunca.
   */
  it('sólo devuelve zonas que leen credenciales de entrada', () => {
    expect(zonesTicketsCanOpen()).toEqual(['gate_tickets', 'athletes_coaches'])
  })

  it('deja afuera las zonas que no leen entradas', () => {
    for (const scope of zonesTicketsCanOpen()) {
      expect(canZoneScanCredential(scope, 'ticket')).toBe(true)
    }
    expect(zonesTicketsCanOpen()).not.toContain('athletes_only')
    expect(zonesTicketsCanOpen()).not.toContain('staff_only')
  })
})

describe('securityZoneService — control de ingreso (segunda puerta)', () => {
  it('se elige como tipo de zona y lee lo mismo que la puerta general', async () => {
    const { getZoneScopeOptions, STATION_ZONE_SCOPES } = await import('../src/services/securityZoneService.js')
    expect(STATION_ZONE_SCOPES).toContain('gate_control')
    expect(getZoneScopeOptions((key) => key).map(([scope]) => scope)).toContain('gate_control')
    expect(validateZoneForm({ name: 'Puerta 2', scope: 'gate_control' }).isValid).toBe(true)
    expect(buildZonePayload({ name: 'Puerta 2', scope: 'gate_control' }).scope).toBe('gate_control')
    expect(getZoneScopeCredentials('gate_control')).toEqual(getZoneScopeCredentials('gate_tickets'))
  })

  it('una entrada nunca declara esa zona: no es algo que abra una credencial', async () => {
    const { zonesTicketsCanOpen } = await import('../src/services/securityZoneService.js')
    expect(ZONE_SCOPES).not.toContain('gate_control')
    expect(zonesTicketsCanOpen()).not.toContain('gate_control')
  })
})
