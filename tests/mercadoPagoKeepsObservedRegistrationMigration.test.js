import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  'supabase/migrations/20261218140000_mercado_pago_keeps_observed_registration.sql',
  'utf8',
)

describe('Mercado Pago no pisa una inscripción observada', () => {
  it('solo confirma inscripciones pendientes de pago o pagadas', () => {
    expect(migration).toContain("and status in ('pendiente_pago', 'pagada')")
    expect(migration).toContain("set status = 'confirmada'")
  })

  it('el reembolso no cancela una observada', () => {
    expect(migration).toContain("and status in ('pendiente_pago', 'pagada', 'confirmada')")
  })

  it('no cambia firma ni permisos de la RPC', () => {
    expect(migration).toContain('create or replace function public.apply_mercado_pago_payment')
    expect(migration).toContain('to service_role')
  })
})
