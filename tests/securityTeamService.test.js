import { describe, expect, it } from 'vitest'
import {
  countUnassignedActive,
  createSecurityTeamMember,
  formatSecurityAccessList,
  orderSecurityRoster,
  parseSecurityTeamImport,
  validateSecurityTeamMembers,
} from '../src/services/securityTeamService.js'

describe('securityTeamService', () => {
  it('valida y normaliza un equipo antes de enviarlo a la API', () => {
    const result = validateSecurityTeamMembers([
      createSecurityTeamMember('1', { name: ' Ana Pérez ', email: ' ANA@EMPRESA.COM ' }),
      createSecurityTeamMember('2', { name: 'Juan López', email: 'juan@empresa.com' }),
    ])

    expect(result.isValid).toBe(true)
    expect(result.members).toEqual([
      { name: 'Ana Pérez', email: 'ana@empresa.com' },
      { name: 'Juan López', email: 'juan@empresa.com' },
    ])
  })

  it('detecta emails repetidos dentro del mismo equipo', () => {
    const result = validateSecurityTeamMembers([
      createSecurityTeamMember('1', { name: 'Ana Pérez', email: 'ana@empresa.com' }),
      createSecurityTeamMember('2', { name: 'Otra Ana', email: 'ANA@EMPRESA.COM' }),
    ])

    expect(result.isValid).toBe(false)
    expect(result.errors['2'].email).toBe('duplicate')
  })

  it('importa filas separadas por coma, punto y coma o tabulación', () => {
    const result = parseSecurityTeamImport(
      'Ana Pérez, ana@empresa.com\njuan@empresa.com\nMaría López; maria@empresa.com\nPedro Gómez\tpedro@empresa.com',
    )

    expect(result.invalid).toEqual([])
    expect(result.members).toHaveLength(4)
    expect(result.members[1]).toEqual({ name: 'Juan', email: 'juan@empresa.com' })
  })

  it('informa la línea que no contiene un email reconocible', () => {
    const result = parseSecurityTeamImport('Ana Pérez, ana@empresa.com\nEsta fila no tiene email')

    expect(result.members).toHaveLength(1)
    expect(result.invalid).toEqual([{ line: 2, value: 'Esta fila no tiene email' }])
  })

  it('prepara una lista legible de links personales para compartir', () => {
    const text = formatSecurityAccessList([
      {
        user: { name: 'Ana Pérez', email: 'ana@empresa.com' },
        accessUrl: 'https://plu.test/acceso/ana',
      },
      {
        user: { name: 'Juan López', email: 'juan@empresa.com' },
        accessUrl: 'https://plu.test/acceso/juan',
      },
    ])

    expect(text).toContain('Ana Pérez · ana@empresa.com\nhttps://plu.test/acceso/ana')
    const withCode = formatSecurityAccessList([
      {
        user: { name: 'Ana Pérez', email: 'ana@empresa.com' },
        accessCode: 'AB2-K4M',
        accessUrl: 'https://plu.test/acceso/ana',
      },
    ])
    expect(withCode).toContain('AB2-K4M')
    expect(text).toContain('Juan López · juan@empresa.com\nhttps://plu.test/acceso/juan')
  })

  it('permite alta solo con email (deriva nombre) y mantiene error si el nombre explícito es muy corto', () => {
    const emailOnly = validateSecurityTeamMembers([
      createSecurityTeamMember('1', { email: 'ab@empresa.com' }),
      createSecurityTeamMember('2', { name: '', email: 'maria.lopez@empresa.com', zoneId: 'z-1' }),
    ])
    expect(emailOnly.isValid).toBe(true)
    expect(emailOnly.members).toEqual([
      { name: 'Personal Ab', email: 'ab@empresa.com' },
      { name: 'Maria Lopez', email: 'maria.lopez@empresa.com', zoneId: 'z-1' },
    ])

    const shortName = validateSecurityTeamMembers([
      createSecurityTeamMember('1', { name: 'Al', email: 'al@empresa.com' }),
    ])
    expect(shortName.isValid).toBe(false)
    expect(shortName.errors['1'].name).toBe('name')
  })

  it('importa múltiples emails separados por coma en una misma línea', () => {
    const result = parseSecurityTeamImport('uno@empresa.com, dos@empresa.com; tres@empresa.com')
    expect(result.invalid).toEqual([])
    expect(result.members.map((m) => m.email)).toEqual([
      'uno@empresa.com',
      'dos@empresa.com',
      'tres@empresa.com',
    ])
  })

  it('pone primero a quien está activo y todavía no tiene puesto', () => {
    const roster = orderSecurityRoster([
      { name: 'Zoe', status: 'active', securityZoneId: 'zone-1' },
      { name: 'Ana', status: 'disabled', securityZoneId: null },
      { name: 'Luis', status: 'active', securityZoneId: null },
      { name: 'Mario', status: 'active', securityZoneId: null },
    ])

    expect(roster.map((user) => user.name)).toEqual(['Luis', 'Mario', 'Zoe', 'Ana'])
    expect(countUnassignedActive(roster)).toBe(2)
  })
})
