import { useEffect, useMemo, useState } from 'react'
import { FileDown, FlaskConical, LoaderCircle, Receipt, Ticket } from 'lucide-react'
import Button from '../ui/Button.jsx'
import TicketPdfSheet from '../ui/TicketPdfSheet.jsx'
import { Field, Select } from '../ui/FormFields.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { notifyError, notifySuccess } from '../../lib/adminToast.js'
import { formatDayMonth } from '../../lib/format.js'
import { ticketTypeNameParts } from '../../lib/eventPricing.js'
import { ticketPdfFilename, ticketQrText } from '../../lib/ticketPdf.js'
import { useTicketPdfExport } from '../../hooks/useTicketPdfExport.js'
import { validateGuestPerson } from '../../services/guestListService.js'
import { issueGuestTickets, issueTestTicket } from '../../services/ticketApi.js'
import '../../styles/pages/admin-event-security.css'

const EMPTY_PERSON = { fullName: '', dni: '', email: '' }

/**
 * Emitir una entrada a una persona, sin pasar por el checkout: cortesía con QR
 * propio (misma RPC que la lista de invitados), o venta con cobro manual en el
 * diálogo de Cobros. También genera la entrada de prueba de quien opera, que
 * queda en su "Mis tickets" para recorrer QR → puerta.
 *
 * Lo emitido se muestra al instante con su código de puerta: quien la carga en
 * la mesa de acreditación puede dictarlo sin esperar el mail, o bajar el PDF
 * de esa entrada (la misma hoja que descarga el comprador: QR, código de
 * puerta y código de entrada, sin DNI) para imprimirlo o mandarlo.
 *
 * El QR del PDF sale del token que devuelve la emisión: la lista de invitados
 * no lo trae a propósito, así que el PDF se baja acá, al emitir.
 */
export default function AdminEventTicketIssue({
  event,
  canEdit = false,
  onIssued,
  onOpenManualSale,
}) {
  const { t, locale } = useI18n()
  const pdf = useTicketPdfExport()
  const eventSlug = event?.slug ?? ''
  const ticketTypes = useMemo(
    () => (event?.ticketTypes ?? []).filter((type) => type.active !== false),
    [event?.ticketTypes],
  )

  const [ticketTypeId, setTicketTypeId] = useState('')
  const [person, setPerson] = useState(EMPTY_PERSON)
  const [sendEmail, setSendEmail] = useState(true)
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState('')
  const [issued, setIssued] = useState(null)

  useEffect(() => {
    if (!ticketTypeId && ticketTypes.length > 0) setTicketTypeId(ticketTypes[0].id)
  }, [ticketTypeId, ticketTypes])

  if (!canEdit || !eventSlug) return null

  const hasEmail = Boolean(person.email.trim())

  function update(field, value) {
    setPerson((current) => ({ ...current, [field]: value }))
    if (errors[field]) setErrors((current) => ({ ...current, [field]: undefined }))
  }

  async function handleIssue(formEvent) {
    formEvent.preventDefault()
    if (busy) return
    const nextErrors = validateGuestPerson(person)
    if (!ticketTypeId) nextErrors.ticketTypeId = 'admin.ticketIssue.errorType'
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return

    setBusy('issue')
    try {
      const outcome = await issueGuestTickets(eventSlug, {
        ticketTypeId,
        label: '',
        sendEmail: sendEmail && hasEmail,
        guests: [
          {
            fullName: person.fullName.trim(),
            dni: person.dni.replace(/\D/g, ''),
            email: person.email.trim(),
          },
        ],
      })
      if (!outcome.issued) {
        // La RPC omite, no falla, a quien ya tiene entrada en el evento.
        const message = t('admin.ticketIssue.alreadyHasTicket')
        setErrors({ dni: 'admin.ticketIssue.alreadyHasTicket' })
        notifyError(message)
        return
      }
      setIssued({
        kind: 'guest',
        pass: outcome.passes[0] ?? null,
        emailed: outcome.emailed > 0,
        typeName: ticketTypes.find((type) => type.id === ticketTypeId)?.name ?? '',
      })
      setPerson(EMPTY_PERSON)
      notifySuccess(t('admin.ticketIssue.issuedToast'))
      onIssued?.()
    } catch (error) {
      notifyError(error?.message ?? t('admin.ticketIssue.errorFallback'))
    } finally {
      setBusy('')
    }
  }

  async function handleTestTicket() {
    if (busy) return
    setBusy('test')
    try {
      const pass = await issueTestTicket(eventSlug, { ticketTypeId: ticketTypeId || undefined })
      setIssued({
        kind: 'test',
        pass,
        emailed: false,
        typeName: ticketTypes.find((type) => type.id === ticketTypeId)?.name ?? '',
      })
      notifySuccess(t('admin.ticketIssue.testToast'))
      onIssued?.()
    } catch (error) {
      notifyError(error?.message ?? t('admin.ticketIssue.errorFallback'))
    } finally {
      setBusy('')
    }
  }

  function downloadPdf() {
    const pass = issued?.pass
    const qrText = ticketQrText({ qrToken: pass?.qrToken, eventSlug })
    if (!qrText || pdf.busy) return
    const holder = pass.attendeeName || ''
    const filename = ticketPdfFilename({ eventSlug, holders: [holder], code: pass.ticketCode })
    const isoDate = /^\d{4}-\d{2}-\d{2}/.test(String(event.dateISO ?? '')) ? event.dateISO : ''
    return pdf.run({
      items: [
        {
          ticket: { id: pass.ticketCode || 'pass' },
          qrText,
          filename,
          props: {
            eventTitle: event.title || '',
            date: event.date || (isoDate ? formatDayMonth(isoDate.slice(0, 10), locale) : ''),
            venue: event.venue || event.location || '',
            accessTitle: ticketTypeNameParts(pass.credentialLabel || issued.typeName, locale).title,
            holder,
            gateCode: pass.gateCode || '',
            ticketCode: pass.ticketCode || '',
          },
        },
      ],
      heroUrl: event.heroImageUrl ?? null,
      filename,
      title: event.title || '',
    })
  }

  const canDownloadPdf = Boolean(issued?.pass?.qrToken)

  return (
    <section
      className="admin-event-security admin-ticket-issue"
      aria-labelledby="admin-ticket-issue-title"
    >
      <header className="admin-event-security__head">
        <div className="admin-event-security__head-copy">
          <h3 id="admin-ticket-issue-title">{t('admin.ticketIssue.title')}</h3>
          <p className="admin-event-security__lead">{t('admin.ticketIssue.lead')}</p>
        </div>
        <div className="admin-ticket-issue__aside">
          {onOpenManualSale ? (
            <button
              type="button"
              className="admin-event-security__toggle"
              onClick={() => onOpenManualSale(eventSlug)}
            >
              <Receipt size={14} aria-hidden />
              {t('admin.ticketIssue.manualSale')}
            </button>
          ) : null}
          {ticketTypes.length > 0 ? (
            <button
              type="button"
              className="admin-event-security__toggle"
              disabled={Boolean(busy)}
              onClick={handleTestTicket}
            >
              {busy === 'test' ? (
                <LoaderCircle size={14} aria-hidden className="is-spinning" />
              ) : (
                <FlaskConical size={14} aria-hidden />
              )}
              {t('admin.ticketIssue.testTicket')}
            </button>
          ) : null}
        </div>
      </header>

      {ticketTypes.length === 0 ? (
        <p className="admin-event-security__lifecycle-note" role="note">
          {t('admin.guestList.noTicketTypes')}
        </p>
      ) : (
        <form className="admin-ticket-issue__form" onSubmit={handleIssue} noValidate>
          <Select
            name="ticket-issue-type"
            label={t('admin.ticketIssue.type')}
            value={ticketTypeId}
            error={errors.ticketTypeId ? t(errors.ticketTypeId) : undefined}
            onChange={(changeEvent) => setTicketTypeId(changeEvent.target.value)}
            options={ticketTypes.map((type) => [type.id, type.name])}
          />
          <Field
            name="ticket-issue-name"
            label={t('admin.ticketIssue.name')}
            value={person.fullName}
            autoComplete="off"
            error={errors.fullName ? t(errors.fullName) : undefined}
            onChange={(changeEvent) => update('fullName', changeEvent.target.value)}
          />
          <Field
            name="ticket-issue-dni"
            label={t('admin.ticketIssue.dni')}
            value={person.dni}
            inputMode="numeric"
            autoComplete="off"
            error={errors.dni ? t(errors.dni) : undefined}
            onChange={(changeEvent) => update('dni', changeEvent.target.value)}
          />
          <Field
            name="ticket-issue-email"
            type="email"
            label={t('admin.ticketIssue.email')}
            value={person.email}
            autoComplete="off"
            error={errors.email ? t(errors.email) : undefined}
            onChange={(changeEvent) => update('email', changeEvent.target.value)}
          />
          <label className="admin-guest-list__checkbox admin-ticket-issue__mail">
            <input
              type="checkbox"
              checked={sendEmail && hasEmail}
              disabled={!hasEmail || Boolean(busy)}
              onChange={(changeEvent) => setSendEmail(changeEvent.target.checked)}
            />
            <span>
              {t('admin.ticketIssue.sendEmail')}
              <small>
                {hasEmail ? t('admin.ticketIssue.sendEmailHint') : t('admin.ticketIssue.noEmailHint')}
              </small>
            </span>
          </label>
          <div className="admin-ticket-issue__submit">
            <Button type="submit" disabled={Boolean(busy)}>
              {busy === 'issue' ? (
                <LoaderCircle size={15} aria-hidden className="is-spinning" />
              ) : (
                <Ticket size={15} aria-hidden />
              )}
              {busy === 'issue' ? t('admin.ticketIssue.issuing') : t('admin.ticketIssue.submit')}
            </Button>
          </div>
        </form>
      )}

      {issued?.pass ? (
        <div className="admin-ticket-issue__result" role="status" aria-live="polite">
          <div className="admin-ticket-issue__result-who">
            <strong>{issued.pass.attendeeName}</strong>
            <small>
              {issued.kind === 'test'
                ? t('admin.ticketIssue.resultTest')
                : issued.emailed
                  ? t('admin.ticketIssue.resultEmailed', { email: issued.pass.email })
                  : t('admin.ticketIssue.resultNoEmail')}
            </small>
          </div>
          <div className="admin-ticket-issue__result-code">
            <span>{t('admin.ticketIssue.gateCode')}</span>
            <strong className="data-table__mono">{issued.pass.gateCode || '—'}</strong>
            <small className="data-table__mono">{issued.pass.ticketCode}</small>
          </div>
          {canDownloadPdf ? (
            <div className="admin-ticket-issue__result-pdf">
              <Button variant="outline" onClick={downloadPdf} disabled={pdf.busy} aria-busy={pdf.busy}>
                {pdf.busy ? (
                  <LoaderCircle size={15} aria-hidden className="is-spinning" />
                ) : (
                  <FileDown size={15} aria-hidden />
                )}
                {pdf.busy ? t('admin.ticketIssue.pdfBusy') : t('admin.ticketIssue.pdf')}
              </Button>
              {pdf.failed ? (
                <small role="alert">{t('admin.ticketIssue.pdfFailed')}</small>
              ) : (
                <small>{t('admin.ticketIssue.pdfHint')}</small>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {pdf.job ? (
        <div className="ticket-pdf-stage" ref={pdf.stageRef} aria-hidden>
          {pdf.job.items.map((item) => (
            <TicketPdfSheet key={item.ticket.id} {...item.props} heroSrc={pdf.job.heroSrc} />
          ))}
        </div>
      ) : null}
    </section>
  )
}
