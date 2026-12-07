import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createSupabaseAthleteRepository } from '../server/modules/athletes/supabaseAthleteRepository.js'
import { readLiveSyncKey } from '../src/services/athleteApi.js'

/**
 * Credenciales en vivo (20271209100000). La cuenta del atleta, la puerta y la
 * grilla pública se enteran de un cambio por un aviso sin datos y releen por
 * la API. Acá se fija el contrato: qué viaja, a quién y con qué permisos, y que
 * la huella del snapshot mire todo lo que el snapshot muestra.
 */

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20271209100000_credential_live_sync.sql'),
  'utf8',
).replace(/\r\n/g, '\n')

function functionBody(name) {
  const start = migration.indexOf(`function ${name}(`)
  expect(start, name).toBeGreaterThan(-1)
  const end = migration.indexOf('$$;', start)
  return migration.slice(start, end)
}

describe('migración de avisos en vivo', () => {
  it('rellena la clave antes de crear los triggers, así el backfill no avisa a nadie', () => {
    const backfill = migration.indexOf('set live_sync_key = gen_random_uuid()')
    const firstTrigger = migration.indexOf('create trigger')
    expect(backfill).toBeGreaterThan(-1)
    expect(backfill).toBeLessThan(firstTrigger)
    expect(migration).toContain('alter column live_sync_key set not null')
  })

  it('los avisos no llevan datos de la persona', () => {
    const account = functionBody('plu_private.send_account_sync')
    expect(account).toContain("jsonb_build_object('scope', 'account')")
    expect(account).toContain("'account-sync:' || v_key::text")
    // El tópico sale de la clave aleatoria, nunca del id ni del token del QR.
    expect(account).not.toMatch(/credential_token|'account-sync:' \|\| a\.id/)

    const event = functionBody('plu_private.send_event_notice')
    expect(event).toContain("jsonb_build_object('eventSlug', v_slug)")
    expect(migration.match(/jsonb_build_object\(/g)).toHaveLength(2)
  })

  it('un fallo del aviso no frena el cambio que lo origina', () => {
    for (const name of ['plu_private.send_account_sync', 'plu_private.send_event_notice']) {
      expect(functionBody(name)).toMatch(/exception when others then\n(?:\s*--[^\n]*\n)?\s*null;\nend;/)
    }
  })

  it('la puerta se entera de inscripciones, grilla y QR regenerado', () => {
    expect(functionBody('plu_private.registrations_live_notice')).toContain("'registrations-changed'")
    expect(functionBody('plu_private.sessions_live_notice')).toContain("'registrations-changed'")
    expect(functionBody('plu_private.event_days_live_notice')).toContain("'registrations-changed'")
    const athletes = functionBody('plu_private.athletes_live_notice')
    expect(athletes).toContain('c.credential_token is distinct from b.credential_token')
    expect(athletes).toContain("'registrations-changed'")
    expect(migration).toContain('referencing old table as before_rows new table as changed')
  })

  it('cubre cada tabla que cambia la credencial, un trigger por operación', () => {
    for (const table of [
      'memberships',
      'athlete_payment_orders',
      'athlete_profile_notices',
      'event_registrations',
      'athlete_payments',
      'check_ins',
      'event_sessions',
      'event_days',
      'event_platforms',
    ]) {
      expect(migration).toContain(`('${table}', `)
    }
    expect(migration).toContain("foreach v_op in array array['insert', 'update', 'delete']")
    expect(migration).toContain("case when v_op = 'delete' then 'old' else 'new' end")
    expect(migration).toContain(') <> 28 then')
  })

  it('nadie fuera del servidor ejecuta las funciones nuevas', () => {
    const fns = [...migration.matchAll(/create or replace function (plu_private\.[a-z_]+)\(/g)].map(
      (match) => match[1],
    )
    expect(fns.length).toBeGreaterThanOrEqual(10)
    for (const fn of fns) {
      expect(migration).toMatch(new RegExp(`revoke all on function ${fn.replace('.', '\\.')}\\(`))
    }
    expect(migration).toContain(
      'revoke all on function public.get_athlete_snapshot_revision(uuid, uuid)\n  from public, anon, authenticated;',
    )
    expect(migration).toContain(
      'grant execute on function public.get_athlete_snapshot_revision(uuid, uuid) to service_role;',
    )
  })

  it('la huella mira el ingreso de hoy, el evento, la tanda y los días', () => {
    const revision = functionBody('public.get_athlete_snapshot_revision')
    expect(revision).toContain('from public.check_ins c')
    expect(revision).toContain('from public.events e')
    expect(revision).toContain('from public.event_sessions s')
    expect(revision).toContain('from public.event_days d')
    expect(revision).toContain('from public.athlete_profile_notices n')
    expect(revision).toContain('plu_private.competitor_access_window_key(clock_timestamp())')
    expect(revision).toContain('and a.organization_id = p_organization_id')
  })

  it('abre la lectura sólo de los tópicos nuevos', () => {
    expect(migration).toContain("using (realtime.topic() like 'account-sync:%')")
    expect(migration).toContain("using (realtime.topic() like 'event-schedule:%')")
  })
})

describe('readLiveSyncKey', () => {
  it('acepta un uuid y descarta cualquier otra cosa', () => {
    expect(readLiveSyncKey('3F2504E0-4F89-41D3-9A0C-0305E82C3301')).toBe(
      '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
    )
    expect(readLiveSyncKey('account-sync:x')).toBeNull()
    expect(readLiveSyncKey('3f2504e0-4f89-41d3-9a0c-0305e82c3301:otro')).toBeNull()
    expect(readLiveSyncKey(undefined)).toBeNull()
    expect(readLiveSyncKey(42)).toBeNull()
  })
})

describe('huella del snapshot del atleta', () => {
  const fallbackReached = new Error('cálculo viejo')
  function repoWith(rpcResult) {
    const client = {
      rpc: vi.fn(async () => rpcResult),
      from: vi.fn(() => {
        throw fallbackReached
      }),
    }
    return { client, repo: createSupabaseAthleteRepository(client, { organizationId: 'org-1' }) }
  }

  it('sale de una sola consulta', async () => {
    const { client, repo } = repoWith({ data: 'rev-1', error: null })
    await expect(repo.snapshotRevision('ath-1')).resolves.toBe('rev-1')
    expect(client.rpc).toHaveBeenCalledWith('get_athlete_snapshot_revision', {
      p_athlete_id: 'ath-1',
      p_organization_id: 'org-1',
    })
    expect(client.from).not.toHaveBeenCalled()
  })

  it('un atleta que no existe en la organización no comparte huella con nadie', async () => {
    const { repo } = repoWith({ data: null, error: null })
    await expect(repo.snapshotRevision('ath-1')).resolves.toBe('missing:ath-1')
  })

  it('sin la migración cae al cálculo de antes', async () => {
    const { repo } = repoWith({ data: null, error: { code: 'PGRST202', message: 'x' } })
    await expect(repo.snapshotRevision('ath-1')).rejects.toBe(fallbackReached)
  })

  it('otro error no se disfraza de huella vieja', async () => {
    const { client, repo } = repoWith({ data: null, error: { code: '42501', message: 'denied' } })
    await expect(repo.snapshotRevision('ath-1')).rejects.not.toBe(fallbackReached)
    expect(client.from).not.toHaveBeenCalled()
  })
})
