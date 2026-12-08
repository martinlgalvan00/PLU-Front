import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Ban, FileDown, FileUp, ImageDown, LoaderCircle, Plus, UserCheck } from 'lucide-react'
import Button from '../ui/Button.jsx'
import Pill from '../ui/Pill.jsx'
import TicketPdfSheet from '../ui/TicketPdfSheet.jsx'
import { Field, Select } from '../ui/FormFields.jsx'
import AdminDataTable from './AdminDataTable.jsx'
import AdminFilterSearch from './AdminFilterSearch.jsx'
import AdminIconButton from './AdminIconButton.jsx'
import AdminApiConnectionNotice from './AdminApiConnectionNotice.jsx'
import { AdminTableActions, AdminTableActionsEmpty } from './AdminTableCells.jsx'
import { useAdminModal } from './useAdminModal.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import '../../styles/components/admin-toolbar.css'
import '../../styles/pages/admin-event-security.css'
import { notifyError, notifySuccess, notifyWarning } from '../../lib/adminToast.js'
import { guestPassPdfItem } from '../../lib/guestPassPdf.js'
import { useTicketPdfExport } from '../../hooks/useTicketPdfExport.js'
import {
  GUEST_LIST_MAX,
  guestStatus,
  parseGuestList,
  summarizeGuests,
} from '../../services/guestListService.js'
import {
  cancelGuestTicket,
  fetchGuestPasses,
  issueGuestTickets,
  listGuestTickets,
} from '../../services/ticketApi.js'

const INVALID_REASON_KEYS = {
  name: 'admin.guestList.reasonName',
  dni: 'admin.guestList.reasonDni',
  email: 'admin.guestList.reasonEmail',
  duplicate: 'admin.guestList.reasonDuplicate',
}

function formatTime(value, locale) {
  if (!value) return ''
  return new Date(value).toLocaleString(locale === 'en' ? 'en-US' : 'es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
  })
}

/**
 * Lista de invitados del evento: prensa, sponsors o staff externo reciben una
 * entrada sin cargo con QR propio. La puerta la escanea igual que cualquier
 * otra (mismas zonas, mismo "una sola vez"), y ocupa cupo.
 *
 * Carga masiva pegando desde una planilla o importando un CSV; cada línea se
 * valida acá antes de emitir para que el operador corrija la planilla en vez
 * de enterarse por un error del servidor. La baja es individual y con motivo.
 *
 * Cada invitado vigente tiene su PDF (la misma hoja que baja el comprador, sin
 * DNI): de a uno desde la fila, todos juntos en un ZIP, o los recién emitidos
 * apenas termina la carga. El QR se pide al servidor solo al descargar, y cada
 * pedido queda en la auditoría.
 */
export default function AdminEventGuestList({ event, canEdit = false, reloadToken = 0 }) {
  const { locale, t } = useI18n()
  const eventSlug = event?.slug ?? ''
  const ticketTypes = useMemo(
    () => (event?.ticketTypes ?? []).filter((type) => type.active !== false),
    [event?.ticketTypes],
  )

  const [guests, setGuests] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [query, setQuery] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [ticketTypeId, setTicketTypeId] = useState('')
  // Lo que lee Seguridad al escanear (y el sello del PDF). Precargado como en
  // "Emitir entrada"; para prensa o sponsors se cambia antes de emitir.
  const [label, setLabel] = useState(() => t('admin.ticketIssue.labelDefault'))
  const [raw, setRaw] = useState('')
  const [sendEmail, setSendEmail] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [result, setResult] = useState(null)
  const [cancelTarget, setCancelTarget] = useState(null)
  const fileInputRef = useRef(null)
  // Callback ref: la lista aparece recién cuando hay invitados cargados.
  const [rosterEl, setRosterEl] = useState(null)
  const tableLayout = useRosterTableLayout(rosterEl)
  const loadGeneration = useRef(0)
  const pdf = useTicketPdfExport()
  const [pdfLoading, setPdfLoading] = useState('')

  const load = useCallback(async () => {
    if (!eventSlug) return
    const generation = ++loadGeneration.current
    setLoading(true)
    setLoadError(null)
    try {
      const rows = await listGuestTickets(eventSlug)
      if (generation === loadGeneration.current) setGuests(rows)
    } catch (error) {
      if (generation === loadGeneration.current) setLoadError(error)
    } finally {
      if (generation === loadGeneration.current) setLoading(false)
    }
  }, [eventSlug])

  // `reloadToken` cambia cuando se emite una entrada suelta desde el panel de
  // al lado: se recarga la lista sin desmontarla (antes se perdía la planilla
  // pegada, la búsqueda y el resultado de la última carga).
  useEffect(() => {
    void load()
  }, [load, reloadToken])

  useEffect(() => {
    if (!ticketTypeId && ticketTypes.length === 1) setTicketTypeId(ticketTypes[0].id)
  }, [ticketTypeId, ticketTypes])

  const parsed = useMemo(() => parseGuestList(raw), [raw])
  const summary = useMemo(() => summarizeGuests(guests), [guests])

  const rows = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    return guests
      .filter((guest) =>
        normalized
          ? [guest.fullName, guest.dni, guest.email, guest.label]
              .filter(Boolean)
              .some((field) => String(field).toLowerCase().includes(normalized))
          : true,
      )
      .map((guest) => ({ ...guest, id: guest.orderId, state: guestStatus(guest) }))
  }, [guests, query])

  const pdfBusy = pdf.busy || Boolean(pdfLoading)
  const downloadableIds = rows.filter((row) => row.state === 'active').map((row) => row.orderId)

  /**
   * Arma y baja las entradas: PDF (uno suelto o varios en un ZIP) o imagen
   * PNG de la misma hoja, para quien no abre un PDF en el teléfono. Las dos
   * llevan el QR y el código de puerta para dictar si el QR no se lee.
   */
  function runPdf(passes, format = 'pdf') {
    const items = passes
      .filter((pass) => pass.qrToken)
      .map((pass) => guestPassPdfItem(pass, event, locale))
    if (items.length === 0) {
      notifyError(t('admin.guestList.pdfNone'))
      return
    }
    return pdf.run({
      items,
      heroUrl: event?.heroImageUrl ?? null,
      filename: items[0].filename,
      title: event?.title || '',
      separate: items.length > 1,
      zipName: items.length > 1 ? `invitados-${eventSlug}.zip` : '',
      format,
    })
  }

  async function downloadPasses(orderIds, key, format = 'pdf') {
    if (pdfBusy || orderIds.length === 0) return
    setPdfLoading(key)
    try {
      const passes = await fetchGuestPasses(eventSlug, orderIds)
      await runPdf(passes, format)
    } catch (error) {
      notifyError(error?.message ?? t('admin.guestList.pdfFailed'))
    } finally {
      setPdfLoading('')
    }
  }

  async function handleImportFile(fileEvent) {
    const file = fileEvent.target.files?.[0]
    fileEvent.target.value = ''
    if (!file) return
    const text = await file.text()
    setRaw((current) => (current.trim() ? `${current.trim()}\n${text}` : text))
  }

  async function handleSubmit(formEvent) {
    formEvent.preventDefault()
    if (submitting || !ticketTypeId || parsed.guests.length === 0) return
    setSubmitting(true)
    setSubmitError('')
    setResult(null)
    try {
      const outcome = await issueGuestTickets(eventSlug, {
        ticketTypeId,
        label: label.trim(),
        sendEmail,
        guests: parsed.guests.map(({ fullName, dni, email }) => ({ fullName, dni, email })),
      })
      setResult(outcome)
      setRaw('')
      if (outcome.issued > 0) {
        notifySuccess(t('admin.guestList.resultIssued', { count: outcome.issued }))
      } else {
        // Nada nuevo: todos ya tenían entrada o estaban repetidos. No es un éxito.
        notifyWarning(t('admin.guestList.resultNoneIssued'))
      }
      await load()
    } catch (error) {
      const message = error?.message ?? t('admin.ticketOrders.lifecycle.errorFallback')
      setSubmitError(message)
      notifyError(message)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleConfirmCancel(reason) {
    const target = cancelTarget
    if (!target) return
    await cancelGuestTicket(eventSlug, target.orderId, reason)
    notifySuccess(t('admin.guestList.cancelled'))
    setCancelTarget(null)
    await load()
  }

  function renderStatus(row) {
    if (row.state === 'cancelled') {
      return (
        <div className="admin-guest-list__status">
          <Pill tone="neutral">{t('admin.guestList.statusCancelled')}</Pill>
          {row.cancellationReason ? (
            <small title={row.cancellationReason}>{row.cancellationReason}</small>
          ) : null}
        </div>
      )
    }
    if (row.state === 'checked_in') {
      return (
        <div className="admin-guest-list__status">
          <Pill tone="success">{t('admin.guestList.statusCheckedIn')}</Pill>
          <small title={row.checkedInGate ?? undefined}>
            {formatTime(row.checkedInAt, locale)}
          </small>
        </div>
      )
    }
    return <Pill tone="info">{t('admin.guestList.statusActive')}</Pill>
  }

  const validCount = parsed.guests.length
  const canSubmit = Boolean(ticketTypeId) && validCount > 0 && !submitting

  return (
    <section
      className="admin-event-security admin-guest-list"
      aria-labelledby="admin-guest-list-title"
    >
      <header className="admin-event-security__head">
        <div className="admin-event-security__head-copy">
          <h3 id="admin-guest-list-title">{t('admin.guestList.title')}</h3>
          <p className="admin-event-security__lead">{t('admin.guestList.lead')}</p>
        </div>
        {canEdit && ticketTypes.length > 0 ? (
          <button
            type="button"
            className="admin-event-security__toggle"
            aria-expanded={formOpen}
            onClick={() => setFormOpen((open) => !open)}
          >
            {formOpen ? null : <Plus size={14} aria-hidden />}
            {formOpen ? t('admin.guestList.closeForm') : t('admin.guestList.add')}
          </button>
        ) : null}
      </header>

      {canEdit && ticketTypes.length === 0 ? (
        <p className="admin-event-security__lifecycle-note" role="note">
          {t('admin.guestList.noTicketTypes')}
        </p>
      ) : null}

      {formOpen && canEdit ? (
        <form className="admin-guest-list__form" onSubmit={handleSubmit}>
          <div className="admin-guest-list__form-row">
            <Select
              name="guest-ticket-type"
              label={t('admin.guestList.ticketType')}
              value={ticketTypeId}
              onChange={(changeEvent) => setTicketTypeId(changeEvent.target.value)}
              options={[
                ['', t('admin.guestList.ticketTypePlaceholder')],
                ...ticketTypes.map((type) => [type.id, type.name]),
              ]}
              required
            />
            <div className="admin-guest-list__label">
              <Field
                name="guest-label"
                label={t('admin.guestList.label')}
                value={label}
                maxLength={60}
                placeholder={t('admin.guestList.labelPlaceholder')}
                aria-describedby="admin-guest-list-label-hint"
                onChange={(changeEvent) => setLabel(changeEvent.target.value)}
              />
              <small id="admin-guest-list-label-hint">{t('admin.guestList.labelHint')}</small>
            </div>
          </div>

          <div className="admin-guest-list__paste">
            <div className="admin-guest-list__paste-head">
              <label htmlFor="admin-guest-list-paste">{t('admin.guestList.paste')}</label>
              <button
                type="button"
                className="admin-event-security__toggle"
                onClick={() => fileInputRef.current?.click()}
              >
                <FileUp size={14} aria-hidden />
                {t('admin.guestList.importFile')}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.txt,text/csv,text/plain"
                hidden
                onChange={handleImportFile}
              />
            </div>
            <textarea
              id="admin-guest-list-paste"
              rows={6}
              value={raw}
              disabled={submitting}
              placeholder={t('admin.guestList.pastePlaceholder')}
              aria-describedby="admin-guest-list-paste-hint"
              onChange={(changeEvent) => setRaw(changeEvent.target.value)}
            />
            <small id="admin-guest-list-paste-hint">{t('admin.guestList.pasteHint')}</small>
          </div>

          {raw.trim() ? (
            <div className="admin-guest-list__preview" role="status">
              <strong>
                {validCount === 1
                  ? t('admin.guestList.previewOne')
                  : t('admin.guestList.preview', { count: validCount })}
                {parsed.truncated ? ` · ${GUEST_LIST_MAX} max.` : ''}
              </strong>
              {parsed.invalid.length > 0 ? (
                <details>
                  <summary>
                    {parsed.invalid.length === 1
                      ? t('admin.guestList.invalidLinesOne')
                      : t('admin.guestList.invalidLines', { count: parsed.invalid.length })}
                  </summary>
                  <ul>
                    {parsed.invalid.slice(0, 20).map((item) => (
                      <li key={`${item.line}-${item.reason}`}>
                        {t('admin.guestList.invalidLine', {
                          line: item.line,
                          reason: t(INVALID_REASON_KEYS[item.reason]),
                        })}
                        {' — '}
                        <span className="data-table__mono">{item.value}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          ) : null}

          <label className="admin-guest-list__checkbox">
            <input
              type="checkbox"
              checked={sendEmail}
              disabled={submitting}
              onChange={(changeEvent) => setSendEmail(changeEvent.target.checked)}
            />
            <span>
              {t('admin.guestList.sendEmail')}
              <small>{t('admin.guestList.sendEmailHint')}</small>
            </span>
          </label>

          {submitError ? (
            <p className="admin-users__form-error" role="alert">
              {submitError}
            </p>
          ) : null}

          <div className="admin-guest-list__form-actions">
            <Button type="submit" disabled={!canSubmit}>
              {submitting ? (
                <LoaderCircle size={15} aria-hidden className="is-spinning" />
              ) : (
                <UserCheck size={15} aria-hidden />
              )}
              {submitting
                ? t('admin.guestList.submitting')
                : validCount === 1
                  ? t('admin.guestList.submitOne')
                  : t('admin.guestList.submit', { count: validCount })}
            </Button>
          </div>
        </form>
      ) : null}

      {result ? (
        <p className="admin-guest-list__result" role="status">
          {t('admin.guestList.resultIssued', { count: result.issued })}
          {result.emailed > 0
            ? ` · ${t('admin.guestList.resultEmailed', { count: result.emailed })}`
            : ''}
          {result.skipped.length > 0
            ? ` · ${t('admin.guestList.resultSkipped', { count: result.skipped.length })}`
            : ''}
          {result.passes?.length > 0 ? (
            <Button
              variant="outline"
              className="admin-guest-list__result-pdf"
              disabled={pdfBusy}
              aria-busy={pdfLoading === 'issued'}
              // Por la misma ruta que la lista: la hoja sale igual (con las
              // jornadas del pase) y la entrega queda en la auditoría.
              onClick={() =>
                downloadPasses([...new Set(result.passes.map((pass) => pass.orderId))], 'issued')
              }
            >
              {pdfLoading === 'issued' ? (
                <LoaderCircle size={14} aria-hidden className="is-spinning" />
              ) : (
                <FileDown size={14} aria-hidden />
              )}
              {t('admin.guestList.pdfIssued', { count: result.passes.length })}
            </Button>
          ) : null}
        </p>
      ) : null}
      {result?.skipped?.length > 0 ? (
        <details className="admin-guest-list__skipped">
          <summary>{t('admin.guestList.skippedTitle', { count: result.skipped.length })}</summary>
          <ul>
            {result.skipped.map((item) => (
              <li key={`${item.dni}-${item.reason}`}>
                <strong>{item.fullName}</strong> · {item.dni} ·{' '}
                {t(
                  item.reason === 'duplicate_in_list'
                    ? 'admin.guestList.skippedDuplicate'
                    : 'admin.guestList.skippedHasTicket',
                )}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {pdf.failed ? (
        <p className="admin-users__form-error" role="alert">
          {t('admin.guestList.pdfFailed')}
        </p>
      ) : null}
      {result?.emailFailed > 0 ? (
        <p className="admin-users__form-error" role="alert">
          {t('admin.guestList.resultEmailFailed', { count: result.emailFailed })}
        </p>
      ) : null}

      {loadError ? (
        <AdminApiConnectionNotice
          error={loadError}
          retrying={loading}
          onRetry={() => void load()}
        />
      ) : loading && guests.length === 0 ? (
        <p className="admin-event-security__empty">{t('admin.ticketOrders.loading')}</p>
      ) : guests.length === 0 ? (
        <p className="admin-event-security__empty">{t('admin.guestList.empty')}</p>
      ) : (
        <div className="admin-event-security__roster" ref={setRosterEl}>
          <div className="admin-toolbar">
            <div className="admin-toolbar__row admin-guest-list__toolbar">
              <AdminFilterSearch
                placeholder={t('admin.guestList.searchPlaceholder')}
                query={query}
                onQueryChange={setQuery}
              />
              <small className="admin-guest-list__count" role="status">
                {[
                  summary.active === 1
                    ? t('admin.guestList.totalActiveOne')
                    : t('admin.guestList.totalActive', { count: summary.active }),
                  summary.checkedIn === 1
                    ? t('admin.guestList.totalCheckedInOne')
                    : t('admin.guestList.totalCheckedIn', { count: summary.checkedIn }),
                ].join(' · ')}
              </small>
              {canEdit && downloadableIds.length > 0 ? (
                <Button
                  variant="outline"
                  className="admin-guest-list__pdf-all"
                  disabled={pdfBusy}
                  aria-busy={pdfLoading === 'all' || (pdf.busy && !pdfLoading)}
                  onClick={() => downloadPasses(downloadableIds, 'all')}
                >
                  {pdfLoading === 'all' ? (
                    <LoaderCircle size={14} aria-hidden className="is-spinning" />
                  ) : (
                    <FileDown size={14} aria-hidden />
                  )}
                  {pdfBusy
                    ? t('admin.guestList.pdfBusy')
                    : t('admin.guestList.pdfAll', { count: downloadableIds.length })}
                </Button>
              ) : null}
            </div>
          </div>
          <AdminDataTable
            className="admin-data-table--guest-list"
            density="compact"
            layout={tableLayout}
            rows={rows}
            emptyMessage={t('admin.guestList.emptySearch')}
            columns={[
              {
                key: 'fullName',
                label: t('admin.guestList.columnGuest'),
                mobile: 'primary',
                sortable: true,
                render: (row) => (
                  <div className="admin-orders-block__stack">
                    <span className="admin-orders-block__concept">{row.fullName}</span>
                    <span className="data-table__mono admin-orders-block__ref">
                      {row.dni}
                      {row.email ? ` · ${row.email}` : ''}
                    </span>
                  </div>
                ),
              },
              {
                key: 'label',
                label: t('admin.guestList.columnLabel'),
                mobile: 'default',
                width: 140,
                sortable: true,
                render: (row) => row.label || '—',
              },
              {
                key: 'state',
                label: t('admin.guestList.columnStatus'),
                mobile: 'badge',
                width: 220,
                sortable: true,
                render: renderStatus,
              },
              {
                key: 'actions',
                label: t('admin.guestList.columnAction'),
                mobile: 'action',
                width: 148,
                className: 'data-table__column--actions',
                render: (row) =>
                  canEdit && row.state !== 'cancelled' ? (
                    <AdminTableActions>
                      {row.state === 'active' ? (
                        <AdminIconButton
                          icon={pdfLoading === row.orderId ? LoaderCircle : FileDown}
                          spinning={pdfLoading === row.orderId}
                          label={t('admin.guestList.pdfOne', { name: row.fullName })}
                          disabled={pdfBusy}
                          onClick={() => downloadPasses([row.orderId], row.orderId)}
                        />
                      ) : null}
                      {row.state === 'active' ? (
                        <AdminIconButton
                          icon={pdfLoading === `${row.orderId}:png` ? LoaderCircle : ImageDown}
                          spinning={pdfLoading === `${row.orderId}:png`}
                          label={t('admin.guestList.imageOne', { name: row.fullName })}
                          disabled={pdfBusy}
                          onClick={() => downloadPasses([row.orderId], `${row.orderId}:png`, 'png')}
                        />
                      ) : null}
                      <AdminIconButton
                        icon={Ban}
                        label={t('admin.guestList.cancel')}
                        variant="danger"
                        onClick={() => setCancelTarget(row)}
                      />
                    </AdminTableActions>
                  ) : (
                    <AdminTableActionsEmpty />
                  ),
              },
            ]}
          />
        </div>
      )}

      {pdf.job ? (
        <div className="ticket-pdf-stage" ref={pdf.stageRef} aria-hidden>
          {pdf.job.items.map((item) => (
            <TicketPdfSheet key={item.ticket.id} {...item.props} heroSrc={pdf.job.heroSrc} />
          ))}
        </div>
      ) : null}

      {cancelTarget ? (
        <GuestCancelDialog
          guest={cancelTarget}
          onCancel={() => setCancelTarget(null)}
          onConfirm={handleConfirmCancel}
        />
      ) : null}
    </section>
  )
}

/**
 * Cuatro columnas cortas (invitado, rótulo, estado, acciones) entran en una
 * tabla mucho antes que el umbral general de las cards (899 px): en la
 * columna del evento, a 1280 px, cada invitado era una card alta con una
 * franja casi vacía para dos botones. Desde 600 px, tabla.
 */
const ROSTER_TABLE_MIN = 600

function useRosterTableLayout(el) {
  const [layout, setLayout] = useState('auto')
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const sync = () => setLayout(el.clientWidth >= ROSTER_TABLE_MIN ? 'table' : 'auto')
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    sync()
    return () => observer.disconnect()
  }, [el])
  return layout
}

function GuestCancelDialog({ guest, onCancel, onConfirm }) {
  const { t } = useI18n()
  const titleId = useId()
  const reasonId = useId()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const panelRef = useAdminModal(() => {
    if (!busy) onCancel()
  })
  const valid = reason.trim().length >= 3

  async function handleSubmit(formEvent) {
    formEvent.preventDefault()
    if (busy || !valid) return
    setBusy(true)
    setError('')
    try {
      await onConfirm(reason.trim())
    } catch (err) {
      setError(err?.message ?? t('admin.ticketOrders.lifecycle.errorFallback'))
      setBusy(false)
    }
  }

  return createPortal(
    <div className="admin-status-dialog">
      <button
        type="button"
        className="admin-status-dialog__backdrop"
        aria-label={t('admin.ticketOrders.lifecycle.close')}
        disabled={busy}
        onClick={onCancel}
      />
      <form
        ref={panelRef}
        className="admin-status-dialog__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={handleSubmit}
      >
        <header className="admin-status-dialog__head">
          <span className="admin-status-dialog__icon admin-status-dialog__icon--danger" aria-hidden>
            <Ban size={18} />
          </span>
          <div>
            <h2 id={titleId}>{t('admin.guestList.cancelTitle')}</h2>
            <p className="admin-status-dialog__lead">
              {t('admin.guestList.cancelLead', { name: guest.fullName })}
            </p>
          </div>
        </header>
        <div className="admin-status-dialog__field">
          <label htmlFor={reasonId}>{t('admin.guestList.cancelReason')}</label>
          <textarea
            id={reasonId}
            rows={2}
            maxLength={500}
            required
            value={reason}
            disabled={busy}
            placeholder={t('admin.guestList.cancelReasonPlaceholder')}
            onChange={(changeEvent) => setReason(changeEvent.target.value)}
          />
        </div>
        {error ? (
          <p className="admin-status-dialog__error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="admin-status-dialog__actions">
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
            {t('admin.guestList.cancelBack')}
          </Button>
          <Button type="submit" variant="danger" disabled={busy || !valid}>
            {busy ? <LoaderCircle size={15} aria-hidden className="is-spinning" /> : null}
            {t('admin.guestList.cancelConfirm')}
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
