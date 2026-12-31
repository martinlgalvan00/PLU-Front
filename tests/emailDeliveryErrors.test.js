import { describe, expect, it } from 'vitest'
import {
  classifyEmailDeliveryError,
  isRecipientMailboxFullError,
} from '../shared/emailDeliveryErrors.js'
import {
  operatorFailureMessage,
  resolveAuditHeadline,
  synthesizeAuditDiagnosis,
} from '../src/lib/auditPresentation.js'
import { opsAlerts } from '../server/modules/ops/opsHealth.js'
import { createEmailDispatcher } from '../server/modules/notifications/emailDispatcher.js'

const GMAIL_OVER_QUOTA_SMTP =
  "452-4.2.2 The recipient's inbox is out of storage space. Please direct the 452-4.2.2 recipient to 452 4.2.2 https://support.google.com/mail/?p=OverQuotaTemp ffacd0b85a97d-4eee1418e5asi8775019f8f.207 - gsmtp"

describe('emailDeliveryErrors — 452-4.2.2 OverQuotaTemp', () => {
  it('clasifica el error SMTP 452-4.2.2 como casilla llena del destinatario (no caída del sistema)', () => {
    const diagnosis = classifyEmailDeliveryError(GMAIL_OVER_QUOTA_SMTP)
    expect(isRecipientMailboxFullError(GMAIL_OVER_QUOTA_SMTP)).toBe(true)
    expect(diagnosis).toMatchObject({
      code: 'RECIPIENT_MAILBOX_FULL',
      category: 'recipient_soft_bounce',
      severity: 'expected',
      retryable: true,
      isSystemOutage: false,
    })
    expect(diagnosis.title).toMatch(/casilla del destinatario está llena/i)
    expect(diagnosis.fix.length).toBeGreaterThan(0)
  })

  it('traduce el error crudo en Auditoría con titular claro y detalle técnico separado', () => {
    expect(operatorFailureMessage(GMAIL_OVER_QUOTA_SMTP)).toMatch(
      /casilla del destinatario está llena/i,
    )

    const synthesized = synthesizeAuditDiagnosis({ error: GMAIL_OVER_QUOTA_SMTP })
    expect(synthesized).toMatchObject({
      code: 'RECIPIENT_MAILBOX_FULL',
      retryable: true,
      severity: 'expected',
    })

    const headline = resolveAuditHeadline({
      summary: [{ field: 'error', value: GMAIL_OVER_QUOTA_SMTP }],
    })
    expect(headline.headline).toMatch(/casilla del destinatario está llena/i)
    expect(headline.technicalMessage).toContain('452-4.2.2')
  })

  it('informa con claridad en alertas operativas cuando un QR rebota por casilla llena', () => {
    const alerts = opsAlerts({
      qrMail: {
        count: 1,
        recent: [
          {
            reference: 'ENT-999',
            status: 'bounced',
            reasonCode: 'RECIPIENT_MAILBOX_FULL',
            at: '2026-12-21T12:00:00.000Z',
          },
        ],
      },
    })
    expect(alerts).toHaveLength(1)
    expect(alerts[0].line).toMatch(/casilla del destinatario está llena/i)
    expect(alerts[0].line).toMatch(/No es falla de PLU/i)
  })

  it('reprograma en cola el envío cuando el proveedor devuelve 452-4.2.2 OverQuotaTemp', async () => {
    const stored = new Map()
    const repository = {
      async beginEmail(input) {
        const row = {
          id: 'log-1',
          idempotency_key: input.idempotencyKey,
          template_key: input.type,
          recipient_email: input.to,
          payload: input.params,
          status: 'processing',
          attempts_count: 1,
        }
        stored.set(row.id, row)
        return { emailLog: row, created: true }
      },
      async completeEmail(id, patch) {
        const row = stored.get(id)
        Object.assign(row, {
          status: patch.status,
          error: patch.error,
          error_code: patch.errorCode,
          next_retry_at: patch.nextRetryAt,
        })
        return row
      },
      async findSuppression() {
        return null
      },
    }

    const dispatcher = createEmailDispatcher({
      repository,
      brevo: {
        configured: true,
        async send() {
          throw new Error(GMAIL_OVER_QUOTA_SMTP)
        },
      },
    })

    await expect(
      dispatcher.send('event_announcement', {
        to: 'llena@gmail.com',
        params: {
          name: 'Atleta',
          eventTitle: 'Barbell Submission',
          eventDate: '6 mar',
        },
      }),
    ).rejects.toThrow(/452-4\.2\.2/)

    const saved = stored.get('log-1')
    expect(saved.status).toBe('retrying')
    expect(saved.error_code).toBe('RECIPIENT_MAILBOX_FULL')
    expect(saved.next_retry_at).toBeTruthy()
  })
})
