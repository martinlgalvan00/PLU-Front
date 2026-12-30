import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildMembershipShirtExport,
  MEMBERSHIP_SHIRT_SIZES,
  membershipShirtStatus,
  summarizeMembershipShirts,
} from '../shared/membershipShirt.js'
import {
  applyMembershipShirtUpdate,
  filterMembershipShirtRows,
  membershipShirtAccessKey,
  membershipShirtSizeRank,
} from '../src/services/membershipShirtService.js'
import copy from '../src/i18n/locales/membershipShirt.js'

const rows = [
  { athleteId: 'a', fullName: 'Belén Gómez', size: 'M', deliveredAt: null, eligible: true },
  {
    athleteId: 'b',
    fullName: 'Juan Paz',
    size: 'M',
    deliveredAt: '2027-01-01T01:00:00Z',
    eligible: true,
  },
  {
    athleteId: 'c',
    fullName: 'Eva Ruiz',
    size: null,
    deliveredAt: null,
    eligible: true,
    scheduled: true,
  },
]

describe('remera de afiliados', () => {
  it('la migración acepta exactamente los talles compartidos', () => {
    const sql = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/20280205100000_membership_shirts.sql'),
      'utf8',
    )
    const lists = [...sql.matchAll(/in \((('XS'[^)]*))\)/g)].map((match) =>
      match[1].split(',').map((item) => item.trim().replaceAll("'", '')),
    )
    expect(lists).toHaveLength(2)
    for (const list of lists) expect(list).toEqual([...MEMBERSHIP_SHIRT_SIZES])
    expect(sql).toContain('unique (athlete_id, season)')
    expect(sql).toContain('enable row level security')
    expect(sql).not.toMatch(/grant [^;]* to (anon|authenticated)/)
  })

  it('resume totales generales y por talle', () => {
    const summary = summarizeMembershipShirts(rows)
    expect(summary).toMatchObject({ total: 3, missing: 1, pending: 1, delivered: 1 })
    expect(summary.sizes.find((bucket) => bucket.size === 'M')).toEqual({
      size: 'M',
      total: 2,
      pending: 1,
      delivered: 1,
    })
  })

  it('exporta la fecha de entrega en el día de Argentina', () => {
    const exported = buildMembershipShirtExport('2026', rows)
    expect(exported.rows[1]).toMatchObject({ estado: 'Entregada', entregada_el: '2026-12-31' })
    expect(exported.rows[2]).toMatchObject({ estado: 'Sin talle', afiliacion: 'Programada' })
    expect(exported.rows[2]).toMatchObject({ talle_pedido_el: '', entregada_por: '' })
    expect(exported.totals.at(-2)).toEqual({
      talle: 'Total con talle',
      total: 2,
      pendientes: 1,
      entregadas: 1,
    })
  })

  it('exporta cuándo se pidió el talle y quién entregó, sin el id interno', () => {
    const [row] = buildMembershipShirtExport('2026', [
      {
        ...rows[1],
        requestedAt: '2026-03-02T01:00:00Z',
        deliveredBy: '7c1e:finanzas@plu.test',
      },
    ]).rows
    expect(row).toMatchObject({ talle_pedido_el: '2026-03-01', entregada_por: 'finanzas@plu.test' })
  })

  it('exporta todas las temporadas con la de cada fila y sus totales', () => {
    const mixed = [
      { ...rows[0], season: '2026' },
      { ...rows[1], season: '2027' },
      { ...rows[2], season: '2027' },
    ]
    const exported = buildMembershipShirtExport(null, mixed)
    expect(exported.rows.map((row) => row.temporada)).toEqual(['2026', '2027', '2027'])
    expect(exported.seasons).toEqual([
      { temporada: '2027', con_talle: 1, pendientes: 0, entregadas: 1, sin_talle: 1 },
      { temporada: '2026', con_talle: 1, pendientes: 1, entregadas: 0, sin_talle: 0 },
    ])
    expect(buildMembershipShirtExport('2026', rows).seasons).toEqual([])
  })

  it('actualizar una temporada no toca otra del mismo atleta', () => {
    const same = [
      { athleteId: 'a', season: '2026', size: 'M' },
      { athleteId: 'a', season: '2027', size: 'M' },
    ]
    const next = applyMembershipShirtUpdate(same, 'a', { id: 's', season: '2027', size: 'L' })
    expect(next.map((row) => row.size)).toEqual(['M', 'L'])
  })

  it('solo consulta con afiliación vigente o programada', () => {
    const today = new Date('2026-12-29T12:00:00')
    const base = {
      id: 'm1',
      status: 'activa',
      startDate: '2026-01-01',
      expirationDate: '2026-12-31',
    }
    expect(membershipShirtAccessKey([base], today)).toBe('m1@2026-12-31')
    expect(
      membershipShirtAccessKey(
        [{ ...base, id: 'm2', startDate: '2027-01-01', expirationDate: '2027-12-31' }, base],
        today,
      ),
    ).toBe('m1@2026-12-31,m2@2027-12-31')
    // Una renovación automática extiende la misma fila y obliga a releer.
    expect(membershipShirtAccessKey([{ ...base, expirationDate: '2027-12-31' }], today)).not.toBe(
      membershipShirtAccessKey([base], today),
    )
    // Reloj adelantado un día: igual consulta.
    expect(membershipShirtAccessKey([base], new Date('2027-01-01T12:00:00'))).not.toBe('')
    expect(membershipShirtAccessKey([base], new Date('2027-01-05T12:00:00'))).toBe('')
    expect(
      membershipShirtAccessKey(
        [null, { ...base, status: 'cancelada' }, { ...base, status: 'pendiente_pago' }],
        today,
      ),
    ).toBe('')
  })

  it('filtra sin tildes y recalcula el estado al actualizar', () => {
    const roster = rows.map((row) => ({
      ...row,
      status: membershipShirtStatus(row),
      search: row.fullName
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase(),
    }))
    expect(filterMembershipShirtRows(roster, { query: 'BELEN' })).toHaveLength(1)
    expect(filterMembershipShirtRows(roster, { query: 'gomez  belen' })).toHaveLength(1)
    expect(
      filterMembershipShirtRows([{ search: 'ana 30111222' }], { query: '30.111.222' }),
    ).toHaveLength(1)
    expect(filterMembershipShirtRows(roster, { status: 'pending', size: 'M' })).toHaveLength(1)
    const next = applyMembershipShirtUpdate(roster, 'c', {
      id: 's3',
      size: '4XL',
      deliveredAt: null,
    })
    expect(next[2]).toMatchObject({ shirtId: 's3', status: 'pending' })
    expect(membershipShirtSizeRank({ size: 'XL' })).toBeLessThan(membershipShirtSizeRank(next[2]))
  })

  it('los textos en español e inglés tienen las mismas claves', () => {
    const keys = (node, prefix = '') =>
      Object.entries(node).flatMap(([key, value]) =>
        typeof value === 'string' ? [prefix + key] : keys(value, `${prefix}${key}.`),
      )
    const known = new Set(keys(copy.es))
    expect(keys(copy.en).sort()).toEqual([...known].sort())
    for (const file of [
      'src/pages/profile/MembershipShirtSection.jsx',
      'src/components/admin/MembershipShirtsPanel.jsx',
      'src/services/membershipShirtService.js',
    ]) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8')
      for (const [, key] of source.matchAll(/'((?:admin|account|errors)\.[\w.]+)'/g)) {
        expect(known.has(key), key).toBe(true)
      }
    }
  })
})
