import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  'supabase/migrations/20261218112138_registration_status_closes_linked_order.sql',
  'utf8',
)

describe('cancelar o confirmar una inscripción cierra el cobro vinculado', () => {
  it('cierra solo la transferencia de inscripción abierta y sin comprobante', () => {
    expect(migration).toContain("v_order.concept = 'registration'")
    expect(migration).toContain("v_order.method = 'manual_link'")
    expect(migration).toContain("v_order.status in ('creado', 'pendiente', 'validacion_manual')")
    expect(migration).toContain('v_order.payment_proof_path is null')
    expect(migration).toContain("using errcode = 'PLU34'")
  })

  it('al confirmar deja el cobro resuelto por otra vía, sin acreditarlo', () => {
    expect(migration).toContain("when p_status = 'confirmada' then 'resolved_off_platform'")
    expect(migration).toContain("'payment_order.resolved_off_platform'")
    expect(migration).not.toContain("status = 'aprobado',\n        cancelled_at")
  })

  it('cierra las inscripciones ya canceladas cuyo cobro seguía abierto', () => {
    expect(migration).toContain("r.status = 'cancelada'")
    expect(migration).toContain("'backfill', true")
    expect(migration).toContain('do $verification$')
  })
})
