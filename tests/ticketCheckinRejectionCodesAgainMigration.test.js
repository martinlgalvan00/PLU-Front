import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  'supabase/migrations/20271220100000_ticket_checkin_rejection_codes_again.sql',
  'utf8',
)
const body = migration.slice(
  migration.indexOf('create or replace function public.staff_check_in_ticket('),
  migration.indexOf('$$;'),
)

describe('migración: el ingreso de entradas vuelve a dar un código por motivo', () => {
  it('no vigente o fuera de jornada es PLU14 y la zona equivocada PLU16', () => {
    expect(body).toMatch(/todavía no está habilitada[^;]*errcode = 'PLU14'/)
    expect(body).toMatch(/jornada de hoy[^;]*errcode = 'PLU14'/)
    expect(body).toMatch(/no habilita esta zona[^;]*errcode = 'PLU16'/)
    expect(body).toMatch(/ya venció[^;]*errcode = 'PLU15'/)
  })

  it('PLU05 queda solo para la falta de pago', () => {
    expect(body.match(/errcode = 'PLU05'/g)).toHaveLength(1)
    expect(body).toMatch(/no tiene el pago acreditado[^;]*errcode = 'PLU05'/)
  })

  it('conserva el bloqueo del juego y el uso único por jornada', () => {
    expect(body).toContain('plu_private.lock_ticket_bundle(v_ticket_id)')
    expect(body).toMatch(/unique_violation[\s\S]*errcode = 'PLU06'/)
    expect(body).toContain("'ticket.checked_in'")
  })

  it('verifica los códigos al aplicarse', () => {
    expect(migration).toContain('do $verification$')
  })
})
