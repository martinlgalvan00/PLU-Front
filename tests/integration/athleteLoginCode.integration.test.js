import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSupabaseTestClient } from './helpers/supabaseTestClient.js'
import { hashLoginCode, LOGIN_CODE_MAX_ATTEMPTS } from '../../server/services/athleteLoginCode.js'

/**
 * «Entrar con un código por mail» contra las funciones instaladas
 * (20280201100000_athlete_login_codes.sql): vencimiento, uso único, intentos
 * y que pedir otro código mate el anterior. Atleta inventado, se borra al final.
 */
describe('issue/consume_athlete_login_code', () => {
  const admin = createSupabaseTestClient()
  let athleteId

  const hash = (code) => hashLoginCode({ athleteId, code })
  const issue = async (code, expiresAt = new Date(Date.now() + 10 * 60 * 1000)) => {
    const { data, error } = await admin.rpc('issue_athlete_login_code', {
      p_athlete_id: athleteId,
      p_code_hash: hash(code),
      p_expires_at: expiresAt.toISOString(),
    })
    expect(error).toBeNull()
    return data
  }
  const consume = async (code) => {
    const { data, error } = await admin.rpc('consume_athlete_login_code', {
      p_athlete_id: athleteId,
      p_code_hash: hash(code),
      p_max_attempts: LOGIN_CODE_MAX_ATTEMPTS,
    })
    expect(error).toBeNull()
    return data
  }

  beforeAll(async () => {
    const suffix = randomUUID().slice(0, 8)
    const { data, error } = await admin
      .from('athletes')
      .insert({
        full_name: 'Codigo Prueba',
        document_id: `9${Date.now().toString().slice(-7)}`,
        email: `codigo-${suffix}@pluarg.test`,
        status: 'registrado',
      })
      .select('id')
      .single()
    expect(error).toBeNull()
    athleteId = data.id
  })

  afterAll(async () => {
    if (athleteId) await admin.from('athletes').delete().eq('id', athleteId)
  })

  it('canjea una sola vez', async () => {
    expect(await issue('204718')).toBe(true)
    expect(await consume('204718')).toEqual({ ok: true })
    expect(await consume('204718')).toEqual({ ok: false, reason: 'used' })
  })

  it('pedir otro código deja sin efecto el anterior', async () => {
    await issue('111111')
    await issue('222222')
    expect(await consume('111111')).toMatchObject({ ok: false, reason: 'mismatch' })
    expect(await consume('222222')).toEqual({ ok: true })
  })

  it('un código vencido no entra', async () => {
    await issue('333333')
    const { error } = await admin
      .from('athlete_login_codes')
      .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .eq('athlete_id', athleteId)
      .is('used_at', null)
    expect(error).toBeNull()
    expect(await consume('333333')).toEqual({ ok: false, reason: 'expired' })
  })

  it('no emite un código que ya nació vencido', async () => {
    expect(await issue('444444', new Date(Date.now() - 1000))).toBe(false)
  })

  it('agotados los intentos, ni el código correcto entra', async () => {
    await issue('555555')
    for (let attempt = 1; attempt < LOGIN_CODE_MAX_ATTEMPTS; attempt += 1) {
      expect(await consume('000000')).toMatchObject({ ok: false, reason: 'mismatch' })
    }
    expect(await consume('000000')).toMatchObject({ ok: false, reason: 'locked' })
    expect(await consume('555555')).toEqual({ ok: false, reason: 'locked' })
  })

  it('sin código emitido responde missing', async () => {
    const { data, error } = await admin.rpc('consume_athlete_login_code', {
      p_athlete_id: randomUUID(),
      p_code_hash: 'x',
      p_max_attempts: 5,
    })
    expect(error).toBeNull()
    expect(data).toEqual({ ok: false, reason: 'missing' })
  })
})
