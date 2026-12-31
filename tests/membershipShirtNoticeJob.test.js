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
        stage: 1,
        shirtUrl: 'https://plu.test/mi-cuenta?section=remera',
      },
    })
    expect(client.rpc).toHaveBeenCalledWith(
      'record_membership_shirt_reminder',
      expect.objectContaining({ p_athlete_id: 'a1', p_season: '2027', p_stage: 1, p_sent: true }),
    )
  })

  it('cada recordatorio tiene su clave y su asunto', async () => {
    const send = vi.fn().mockResolvedValue({ status: 'sent' })
    await run(clientWith({ data: [{ ...ROWS[0], stage: 3 }], error: null }), { send })
    expect(send.mock.calls[0][1]).toMatchObject({
      idempotencyKey: 'email:membership-shirt:a1:2027:3',
      subject: 'Último aviso: elegí el talle de tu remera · PLU ARG',
      params: { stage: 3 },
    })
  })

  it('un mail que falla no frena a los demás ni cuenta como enviado', async () => {
    const client = clientWith({ data: ROWS, error: null })
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('brevo caído'))
      .mockResolvedValueOnce({ status: 'sent' })
    expect(await run(client, { send })).toEqual({ processed: 2, sent: 1, failed: 1 })
    const recorded = client.rpc.mock.calls
      .filter(([name]) => name === 'record_membership_shirt_reminder')
      .map(([, args]) => [args.p_athlete_id, args.p_sent])
    expect(recorded).toEqual([
      ['a1', false],
      ['b2', true],
    ])
  })

  it('si el outbox lo dejó en cola para reintentar, cuenta como enviado', async () => {
    const queued = Object.assign(new Error('429'), { emailLog: { status: 'retrying' } })
    const send = vi.fn().mockRejectedValue(queued)
    const result = await run(clientWith({ data: [ROWS[0]], error: null }), { send })
    expect(result).toEqual({ processed: 1, sent: 1, failed: 0 })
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
    const last = renderEmail('membership_shirt_size', { season: '2027', stage: 3 })
    expect(last.textContent).toContain('Último aviso para elegir tu talle')
    expect(last.textContent).toContain('todavía no elegiste el talle')
  })
})
