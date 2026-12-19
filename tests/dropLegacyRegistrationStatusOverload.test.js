import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(
  'supabase/migrations/20261218114255_drop_legacy_registration_status_overload.sql',
  'utf8',
)
const posture = readFileSync('supabase/tests/schema_posture.sql', 'utf8')

describe('el cambio de estado de una inscripción queda con una sola firma', () => {
  it('retira la versión de cuatro argumentos, que no cierra el cobro', () => {
    expect(migration).toContain(
      'drop function if exists public.staff_set_registration_status(uuid, text, text, text);',
    )
    expect(migration).toContain(
      "to_regprocedure('public.staff_set_registration_status(uuid, text, text, text)') is not null",
    )
    expect(migration).toContain("position('v_close_order' in v_def) = 0")
  })

  it('la postura del esquema exige la firma de cinco argumentos', () => {
    expect(posture).toContain(
      "'public.staff_set_registration_status(uuid, text, text, text, text)'",
    )
    expect(posture).toContain(
      "to_regprocedure('public.staff_set_registration_status(uuid, text, text, text)') is not null",
    )
    expect(posture).not.toContain(
      "    'public.staff_set_registration_status(uuid, text, text, text)',",
    )
  })
})
