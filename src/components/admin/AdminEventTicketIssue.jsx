import { useEffect, useMemo, useState } from 'react'
import { FileDown, FlaskConical, ImageDown, LoaderCircle, Receipt, Ticket } from 'lucide-react'
import Button from '../ui/Button.jsx'
import TicketPdfSheet from '../ui/TicketPdfSheet.jsx'
import { Field, Select } from '../ui/FormFields.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { notifyError, notifySuccess } from '../../lib/adminToast.js'
import { guestPassPdfItem } from '../../lib/guestPassPdf.js'
import { useTicketPdfExport } from '../../hooks/useTicketPdfExport.js'
import { validateGuestPerson } from '../../services/guestListService.js'
import { fetchGuestPasses, issueGuestTickets, issueTestTicket } from '../../services/ticketApi.js'
import '../../styles/pages/admin-event-security.css'
import EmailFixHint from '../ui/EmailFixHint.jsx'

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
  // Lo que lee Seguridad al escanear y el sello del PDF. Precargado: casi
  // todas las cortesías son invitados especiales, y sin rótulo la puerta sólo
  // muestra el tipo de entrada.
  const [label, setLabel] = useState(() => t('admin.ticketIssue.labelDefault'))
  const [person, setPerson] = useState(EMPTY_PERSON)
  const [sendEmail, setSendEmail] = useState(true)
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState('')
  const [pdfLoading, setPdfLoading] = useState('')
  const [issued, setIssued] = useState(null)

  useEffect(() => {
    // Con varios tipos se elige a propósito: preseleccionar el primero emitía
    // cortesías del tipo equivocado sin que nadie lo notara.
    if (!ticketTypeId && ticketTypes.length === 1) setTicketTypeId(ticketTypes[0].id)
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
        label: label.trim(),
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
      // Un tipo con dos credenciales (Espectador + ENTRENADOR) trae dos pases:
      // el invitado necesita los dos, no solo el primero.
      setIssued({
        kind: 'guest',
        pass: outcome.passes[0] ?? null,
        passes: outcome.passes ?? [],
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
        passes: pass ? [pass] : [],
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

  /** PDF o imagen PNG de la misma hoja: los dos con el QR y el código de puerta. */
  async function downloadPdf(format = 'pdf') {
    const pass = issued?.pass
    if (!pass?.qrToken || pdf.busy || pdfLoading) return
    setPdfLoading(format)
    try {
      // Una cortesía se pide por la misma ruta que la lista: trae las jornadas
      // y el rótulo, y la entrega queda en la auditoría. La de prueba no es
      // de la lista: sale con lo que devolvió la emisión.
      const fresh =
        issued.kind === 'guest' && pass.orderId
          ? ((await fetchGuestPasses(eventSlug, [pass.orderId])) ?? [])
          : []
      const source = fresh.length
        ? fresh
        : issued.passes.map((entry) => ({ ...entry, ticketTypeName: issued.typeName }))
      // Todas las credenciales de la orden en un mismo PDF, una hoja por QR.
      const items = source
        .filter((entry) => entry.qrToken)
        .map((entry) => guestPassPdfItem(entry, event, locale))
      if (items.length === 0) return
      await pdf.run({
        items,
        heroUrl: event.heroImageUrl ?? null,
        filename: items[0].filename,
        title: event.title || '',
        format,
      })
    } catch (error) {
      notifyError(error?.message ?? t('admin.ticketIssue.pdfFailed'))
    } finally {
      setPdfLoading('')
    }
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
            options={[
              ['', t('admin.guestList.ticketTypePlaceholder')],
              ...ticketTypes.map((type) => [type.id, type.name]),
            ]}
          />
          <div className="admin-ticket-issue__label">
            <Field
              name="ticket-issue-label"
              label={t('admin.ticketIssue.label')}
              value={label}
              maxLength={60}
              autoComplete="off"
              aria-describedby="ticket-issue-label-hint"
              onChange={(changeEvent) => setLabel(changeEvent.target.value)}
            />
            <small id="ticket-issue-label-hint">{t('admin.ticketIssue.labelHint')}</small>
          </div>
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
          <EmailFixHint value={person.email} disabled={Boolean(busy)} onAccept={(fix) => update('email', fix)} />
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
                {hasEmail
                  ? t('admin.ticketIssue.sendEmailHint')
                  : t('admin.ticketIssue.noEmailHint')}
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
            {issued.kind === 'guest' && issued.pass.credentialLabel ? (
              <span className="admin-ticket-issue__result-label">
                {issued.pass.credentialLabel}
              </span>
            ) : null}
            <small>
              {issued.kind === 'test'
                ? t('admin.ticketIssue.resultTest')
                : issued.emailed
                  ? t('admin.ticketIssue.resultEmailed', { email: issued.pass.email })
                  : t('admin.ticketIssue.resultNoEmail')}
            </small>
          </div>
          {issued.passes.map((entry) => (
            <div key={entry.qrToken ?? entry.ticketCode} className="admin-ticket-issue__result-code">
              <span>
                {issued.passes.length > 1 && entry.credentialLabel
                  ? `${t('admin.ticketIssue.gateCode')} · ${entry.credentialLabel}`
                  : t('admin.ticketIssue.gateCode')}
              </span>
              <strong className="data-table__mono">{entry.gateCode || '—'}</strong>
              <small className="data-table__mono">{entry.ticketCode}</small>
            </div>
          ))}
          {canDownloadPdf ? (
            <div className="admin-ticket-issue__result-pdf">
              <div className="admin-ticket-issue__result-pdf-actions">
                <Button
                  variant="outline"
                  onClick={() => downloadPdf('pdf')}
                  disabled={pdf.busy || Boolean(pdfLoading)}
                  aria-busy={pdfLoading === 'pdf'}
                >
                  {pdfLoading === 'pdf' ? (
                    <LoaderCircle size={15} aria-hidden className="is-spinning" />
                  ) : (
                    <FileDown size={15} aria-hidden />
                  )}
                  {pdfLoading === 'pdf' ? t('admin.ticketIssue.pdfBusy') : t('admin.ticketIssue.pdf')}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => downloadPdf('png')}
                  disabled={pdf.busy || Boolean(pdfLoading)}
                  aria-busy={pdfLoading === 'png'}
                >
                  {pdfLoading === 'png' ? (
                    <LoaderCircle size={15} aria-hidden className="is-spinning" />
                  ) : (
                    <ImageDown size={15} aria-hidden />
                  )}
                  {pdfLoading === 'png' ? t('admin.ticketIssue.imageBusy') : t('admin.ticketIssue.image')}
                </Button>
              </div>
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
