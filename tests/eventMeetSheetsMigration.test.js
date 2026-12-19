import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const migration = readFileSync('supabase/migrations/20280201100000_event_meet_sheets.sql', 'utf8')

describe('migración de estados de planilla', () => {
  it('guarda una hoja por evento con borrador o publicada', () => {
    expect(migration).toContain('create table public.event_meet_sheets')
    expect(migration).toContain("status in ('draft', 'published')")
    expect(migration).toContain('event_id uuid primary key')
  })

  it('el reemplazo deja la hoja en borrador y el backfill publica lo que ya existía', () => {
    expect(migration).toContain('replace_event_meet_results')
    expect(migration).toContain("status = 'draft'")
    expect(migration).toContain("status = 'published'")
    expect(migration).toContain('from public.event_meet_results')
  })

  it('publicar y retirar son RPC de service_role; el listado público exige hoja publicada', () => {
    expect(migration).toContain('publish_event_meet_sheet')
    expect(migration).toContain('unpublish_event_meet_sheet')
    expect(migration).toContain('list_published_meet_slugs')
    expect(migration).toContain("s.status = 'published'")
    expect(migration).toContain('grant execute on function public.publish_event_meet_sheet')
    expect(migration).toContain('revoke all on public.event_meet_sheets from anon, authenticated')
  })
})
