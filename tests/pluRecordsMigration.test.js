import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync('supabase/migrations/20261218150000_plu_records.sql', 'utf8')

describe('migración del padrón de récords', () => {
  it('exige homologación antes de publicar y conserva historial', () => {
    expect(migration).toContain("status in ('pending', 'observed', 'homologated', 'published', 'superseded', 'rejected')")
    expect(migration).toContain('plu_record_revisions')
    expect(migration).toContain("where status = 'published'")
  })

  it('no abre lectura anónima directa', () => {
    expect(migration).toContain('revoke all on public.plu_records from anon, authenticated')
    expect(migration).toContain('enable row level security')
  })
})
