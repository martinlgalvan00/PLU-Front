import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  'supabase/migrations/20261218124707_analytics_event_report_and_alerts.sql',
  'utf8',
)

describe('informe de evento y alerta de afiliación', () => {
  it('no alerta una afiliación dada de baja con motivo', () => {
    expect(migration).toContain("m.status = 'cancelada'")
    expect(migration).toContain('manual_override_reason')
    expect(migration).toContain("coalesce(nullif(trim(a.full_name), ''), o.reference)")
  })

  it('el informe del evento cuenta entradas principales y no lo ejecuta el navegador', () => {
    expect(migration).toContain('t.is_primary_credential = true')
    expect(migration).toContain(
      'revoke all on function public.get_event_analytics_report(text, uuid)',
    )
    expect(migration).toContain(
      'grant execute on function public.get_event_analytics_report(text, uuid)',
    )
  })
})
