import { useEffect, useId, useRef, useState } from 'react'
import { CheckCircle2, LoaderCircle, Mail, ShieldCheck } from 'lucide-react'
import Button from '../ui/Button.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { enableDoorAthlete, findDoorAthletes } from '../../services/ticketApi.js'
import { doorAthleteView, isDoorAthleteQueryReady } from '../../services/doorAthleteService.js'
import { tidyPersonName } from '../../lib/format.js'

const SEARCH_DEBOUNCE_MS = 250

/**
 * "Entrada → Atleta" (12/12). El atleta no compra entrada: pasa con el QR de
 * su inscripción. Se lo busca por DNI o nombre y, según cómo esté:
 *  - confirmada → «Reenviar QR» al mail de su cuenta (uno por día);
 *  - pendiente u observada → «Habilitar» con un motivo, que confirma la
 *    inscripción y le manda el QR;
 *  - sin afiliación o cancelada → se explica por qué no y se deriva al panel.
 *
 * Reusa la lista de «Aprobar QRs» (mismas filas, tonos y avisos) para que la
 * puerta lea las dos cosas igual. `search` y `enable` se inyectan en tests.
 */
export default function DoorAthleteLookup({
  eventSlug,
  inputRef = null,
  search = findDoorAthletes,
  enable = enableDoorAthlete,
  onBusyChange,
}) {
  const { t } = useI18n()
  const searchId = useId()
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('idle')
  const [athletes, setAthletes] = useState([])
  const [openId, setOpenId] = useState(null)
  const [reasons, setReasons] = useState({})
  const [workingId, setWorkingId] = useState(null)
  const [notices, setNotices] = useState({})
  const [failures, setFailures] = useState({})
  const requestRef = useRef(null)
  const ready = isDoorAthleteQueryReady(query)

  useEffect(() => {
    requestRef.current?.abort()
    if (!ready) {
      setStatus('idle')
      setAthletes([])
      return undefined
    }
    const controller = new AbortController()
    requestRef.current = controller
    const timer = window.setTimeout(async () => {
      setStatus('loading')
      try {
        const found = await search(eventSlug, query, { signal: controller.signal })
        if (controller.signal.aborted) return
        setAthletes(found)
        setStatus('ready')
        // Un solo resultado: abierto, con la acción a mano.
        setOpenId(found.length === 1 ? found[0].registrationId : null)
      } catch (error) {
        if (controller.signal.aborted || error?.name === 'AbortError') return
        setStatus('error')
      }
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [eventSlug, query, ready, search])

  useEffect(() => {
    onBusyChange?.(Boolean(workingId))
  }, [onBusyChange, workingId])

  function noticeFor(mail, athlete) {
    if (mail === 'sent')
      return t('admin.ticketOrders.doorSale.athlete.sent', { email: athlete.emailHint })
    if (mail === 'already') {
      return t('admin.ticketOrders.doorSale.athlete.already', { email: athlete.emailHint })
    }
    return t('admin.ticketOrders.doorSale.athlete.enabledNoMail')
  }

  async function act(athlete, view) {
    const id = athlete.registrationId
    const reason = (reasons[id] ?? '').trim()
    if (view.action === 'enable' && reason.length < 3) {
      setFailures((current) => ({
        ...current,
        [id]: t('admin.ticketOrders.doorSale.athlete.reasonRequired'),
      }))
      return
    }
    setWorkingId(id)
    setFailures(({ [id]: _omit, ...rest }) => rest)
    try {
      const result = await enable(eventSlug, id, view.action === 'enable' ? reason : '')
      if (result?.mail === 'failed') {
        throw new Error(t('admin.ticketOrders.doorSale.athlete.mailFailed'))
      }
      const updated = { ...athlete, ...(result?.athlete ?? {}), status: 'confirmada' }
      setAthletes((current) => current.map((row) => (row.registrationId === id ? updated : row)))
      setNotices((current) => ({ ...current, [id]: noticeFor(result?.mail, updated) }))
    } catch (error) {
      setFailures((current) => ({
        ...current,
        [id]:
          error?.body?.error || error?.message || t('admin.ticketOrders.doorSale.athlete.error'),
      }))
    } finally {
      setWorkingId(null)
    }
  }

  function renderDetail(athlete, view) {
    const id = athlete.registrationId
    const working = workingId === id
    const reasonId = `door-athlete-reason-${id}`
    return (
      <>
        <p className="door-queue__instruction">
          {view.key === 'ready' ? (
            <Mail size={18} aria-hidden />
          ) : (
            <ShieldCheck size={18} aria-hidden />
          )}
          {t(`admin.ticketOrders.doorSale.athlete.state.${view.key}`, { email: athlete.emailHint })}
        </p>
        {notices[id] ? (
          <p className="door-queue__notice" role="status">
            <CheckCircle2 size={16} aria-hidden />
            {notices[id]}
          </p>
        ) : null}
        {failures[id] ? (
          <div className="admin-sheet__alert door-sale__error" role="alert">
            <p>{failures[id]}</p>
          </div>
        ) : null}
        {view.action === 'enable' ? (
          <div className="admin-sheet__field door-queue__email">
            <label className="admin-sheet__label" htmlFor={reasonId}>
              {t('admin.ticketOrders.doorSale.athlete.reason')}
            </label>
            <textarea
              id={reasonId}
              rows={2}
              maxLength={300}
              value={reasons[id] ?? ''}
              disabled={working}
              placeholder={t('admin.ticketOrders.doorSale.athlete.reasonPlaceholder')}
              onChange={(event) =>
                setReasons((current) => ({ ...current, [id]: event.target.value }))
              }
            />
          </div>
        ) : null}
        {view.action ? (
          <div className="door-queue__actions">
            <Button
              type="button"
              variant={view.action === 'resend' ? 'secondary' : 'primary'}
              disabled={Boolean(workingId)}
              aria-busy={working || undefined}
              onClick={() => act(athlete, view)}
            >
              {working ? (
                <LoaderCircle size={16} className="door-queue__spin" aria-hidden />
              ) : view.action === 'resend' ? (
                <Mail size={16} aria-hidden />
              ) : (
                <CheckCircle2 size={16} aria-hidden />
              )}
              {t(
                `admin.ticketOrders.doorSale.athlete.${
                  view.action === 'resend' ? 'resend' : athlete.hasEmail ? 'enable' : 'enableNoMail'
                }`,
              )}
            </Button>
          </div>
        ) : null}
      </>
    )
  }

  function renderItem(athlete) {
    const id = athlete.registrationId
    const open = openId === id
    const panelId = `door-athlete-${id}`
    const view = doorAthleteView(athlete)
    const meta = [
      athlete.dniTail && `DNI •••${athlete.dniTail}`,
      athlete.division,
      athlete.category,
    ].filter(Boolean)
    return (
      <li key={id} className={`door-queue__item${open ? ' is-open' : ''}`}>
        <button
          type="button"
          className="door-queue__row"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpenId(open ? null : id)}
        >
          <span className="door-queue__who">
            <strong>{tidyPersonName(athlete.fullName)}</strong>
            {meta.length ? <small>{meta.join(' · ')}</small> : null}
          </span>
          <span className="door-queue__meta">
            <span className={`door-queue__kind door-queue__kind--${view.kind}`}>
              {t(`admin.ticketOrders.doorSale.athlete.kind.${view.key}`)}
            </span>
          </span>
        </button>
        {open ? (
          <div id={panelId} className="door-queue__detail">
            {renderDetail(athlete, view)}
          </div>
        ) : null}
      </li>
    )
  }

  return (
    <div className="door-queue__results">
      <div className="admin-sheet__field door-queue__search">
        <label className="admin-sheet__label" htmlFor={searchId}>
          {t('admin.ticketOrders.doorSale.athlete.searchLabel')}
        </label>
        <input
          ref={inputRef}
          id={searchId}
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCapitalize="words"
          placeholder={t('admin.ticketOrders.doorSale.athlete.searchPlaceholder')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <p className="door-queue__hint">{t('admin.ticketOrders.doorSale.athlete.searchHint')}</p>
      </div>

      <div aria-live="polite">
        {status === 'loading' ? (
          <p className="door-queue__state">
            <LoaderCircle size={16} className="door-queue__spin" aria-hidden />
            {t('admin.ticketOrders.doorSale.athlete.searching')}
          </p>
        ) : status === 'error' ? (
          <div className="admin-sheet__alert door-sale__error" role="alert">
            <p>{t('admin.ticketOrders.doorSale.athlete.searchError')}</p>
          </div>
        ) : status === 'ready' && athletes.length === 0 ? (
          <div className="door-queue__state">
            <p>
              <strong>
                {t('admin.ticketOrders.doorSale.athlete.empty', { query: query.trim() })}
              </strong>
            </p>
            <p>{t('admin.ticketOrders.doorSale.athlete.emptyHint')}</p>
          </div>
        ) : null}
      </div>

      {status === 'ready' && athletes.length > 0 ? (
        <ul className="door-queue__list">{athletes.map(renderItem)}</ul>
      ) : null}
    </div>
  )
}
