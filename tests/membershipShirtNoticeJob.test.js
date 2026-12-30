import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_SHIRT_NOTICE_BATCH,
  runMembershipShirtNoticeJob,
} from '../server/jobs/membershipShirtNoticeJob.js'
import { renderEmail } from '../server/modules/notifications/emailTemplates.js'
import { jobSchedule } from '../server/routes/internalJobs.js'

const ROWS = [
  { athleteId: 'a1', season: '2027', fullName: 'Ana Gómez', email: 'ana@plu.test' },
  { athleteId: 'b2', season: '2027', fullName: 'Beto Ruiz', email: 'beto@plu.test' },
]
const clientWith = (result) => ({ rpc: vi.fn().mockResolvedValue(result) })
const run = (client, options = {}) =>
  runMembershipShirtNoticeJob({ client, env: {}, appUrl: 'https://plu.test/', ...options })

describe('mail para elegir el talle de la remera', () => {
  it('está apagado hasta que se active a propósito', () => {
    const enabled = (env) =>
      jobSchedule(env).find((job) => job.key === 'membership-shirt-notice').enabled
    expect(enabled({})).toBe(false)
    expect(enabled({ MEMBERSHIP_SHIRT_NOTICE_JOB_ENABLED: 'true' })).toBe(true)
  })

  it('escribe una vez por atleta y temporada, con el enlace al bloque', async () => {
    const client = clientWith({ data: ROWS, error: null })
    const send = vi.fn().mockResolvedValue({ status: 'sent' })
    expect(await run(client, { send })).toEqual({ processed: 2, sent: 2, failed: 0 })
    expect(client.rpc).toHaveBeenCalledWith(
      'list_membership_shirt_reminders',
      expect.objectContaining({ p_limit: DEFAULT_SHIRT_NOTICE_BATCH }),
    )
    expect(send).toHaveBeenCalledWith('membership_shirt_size', {
      to: 'ana@plu.test',
      entityType: 'athlete',
      entityId: 'a1',
      idempotencyKey: 'email:membership-shirt:a1:2027',
      params: {
        name: 'Ana Gómez',
        season: '2027',
        shirtUrl: 'https://plu.test/mi-cuenta?section=remera',
      },
    })
  })

  it('un mail que falla no frena a los demás', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('brevo caído'))
      .mockResolvedValueOnce({ status: 'sent' })
    const result = await run(clientWith({ data: ROWS, error: null }), { send })
    expect(result).toEqual({ processed: 2, sent: 1, failed: 1 })
  })

  it('sin Brevo o sin la migración no escribe ni falla', async () => {
    const client = clientWith({ data: ROWS, error: null })
    expect(await run(client)).toMatchObject({ sent: 0, skipped: 'mail_not_configured' })
    expect(client.rpc).not.toHaveBeenCalled()
    const missing = clientWith({ data: null, error: { code: 'PGRST202', message: 'no existe' } })
    const send = vi.fn()
    expect(await run(missing, { send })).toMatchObject({ sent: 0, skipped: 'migration_missing' })
    expect(send).not.toHaveBeenCalled()
  })

  it.each([
    ['25', 25],
    ['9999', 200],
    ['-1', DEFAULT_SHIRT_NOTICE_BATCH],
    ['abc', DEFAULT_SHIRT_NOTICE_BATCH],
  ])('con tanda %s pide %i', async (value, limit) => {
    const client = clientWith({ data: [], error: null })
    await run(client, { send: vi.fn(), env: { MEMBERSHIP_SHIRT_NOTICE_BATCH_SIZE: value } })
    expect(client.rpc.mock.calls[0][1].p_limit).toBe(limit)
  })

  it('el mail trae la temporada y el enlace', () => {
    const { htmlContent, textContent } = renderEmail('membership_shirt_size', {
      name: 'Ana Gómez',
      season: '2027',
      shirtUrl: 'https://plu.test/mi-cuenta?section=remera',
    })
    expect(htmlContent).toContain('https://plu.test/mi-cuenta?section=remera')
    expect(textContent).toContain('tu afiliación 2027 incluye una remera sin cargo')
  })
})
