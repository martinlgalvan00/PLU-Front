import { forwardRef, useEffect, useId, useRef, useState } from 'react'
import { Check, Clock3, Search, UserRound } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { lookupAdminAthletes } from '../../services/athleteApi.js'
import { MANUAL_PAYMENT_CHOICES } from '../../services/manualEntryService.js'
import { tidyPersonName } from '../../lib/format.js'

const LOOKUP_DELAY_MS = 220

/**
 * Buscador de atletas de las altas manuales: combobox con lista, flechas,
 * Enter y Escape. Busca en el padrón entero (no la foto acotada del panel) y
 * cancela el pedido anterior al seguir tipeando.
 */
export const AdminAthletePicker = forwardRef(function AdminAthletePicker(
  { allowUnlisted = false, value, onChange, onStatus, error = '', disabled = false },
  inputRef,
) {
  const { t } = useI18n()
  const inputId = useId()
  const listId = useId()
  const errorId = useId()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [status, setStatus] = useState('idle')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const changeRef = useRef(null)

  const term = query.trim()

  useEffect(() => {
    onStatus?.(status)
  }, [onStatus, status])

  useEffect(() => {
    if (value || term.length < 2) {
      setResults([])
      setStatus('idle')
      return undefined
    }
    const controller = new AbortController()
    setStatus('loading')
    const timer = window.setTimeout(() => {
      lookupAdminAthletes(term, { signal: controller.signal })
        .then((athletes) => {
          setResults(athletes)
          setActive(athletes.length ? 0 : -1)
          setStatus('ready')
        })
        .catch((cause) => {
          if (controller.signal.aborted) return
          setResults([])
          setStatus(cause?.status === 403 ? 'forbidden' : 'error')
        })
    }, LOOKUP_DELAY_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [term, value])

  const choose = (athlete) => {
    onChange(athlete)
    setOpen(false)
    setQuery('')
    window.requestAnimationFrame(() => changeRef.current?.focus())
  }

  const clear = () => {
    onChange(null)
    window.requestAnimationFrame(() => inputRef?.current?.focus())
  }

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown' && results.length) {
      event.preventDefault()
      setOpen(true)
      setActive((index) => (index + 1) % results.length)
    } else if (event.key === 'ArrowUp' && results.length) {
      event.preventDefault()
      setOpen(true)
      setActive((index) => (index <= 0 ? results.length - 1 : index - 1))
    } else if (event.key === 'Enter' && open && results[active]) {
      event.preventDefault()
      choose(results[active])
    } else if (event.key === 'Escape' && open && term) {
      // Cierra la lista, no la hoja entera.
      event.stopPropagation()
      setOpen(false)
    }
  }

  if (value) {
    return (
      <div className="admin-sheet__field admin-sheet__field--wide">
        <span className="admin-sheet__label" id={`${inputId}-label`}>
          {t('admin.manualEntry.athlete.label')}
        </span>
        <div className="admin-athlete-picker__chosen" aria-labelledby={`${inputId}-label`}>
          <span className="admin-athlete-picker__avatar" aria-hidden>
            <UserRound size={18} />
          </span>
          <span className="admin-athlete-picker__identity">
            <strong>{value.fullName}</strong>
            <span>{athleteMeta(value, t)}</span>
          </span>
          <button
            ref={changeRef}
            type="button"
            className="btn btn--ghost admin-athlete-picker__change"
            onClick={clear}
            disabled={disabled}
          >
            {t('admin.manualEntry.athlete.change')}
          </button>
        </div>
      </div>
    )
  }

  const showList = open && term.length >= 2
  const message =
    status === 'loading'
      ? t('admin.manualEntry.athlete.searching')
      : status === 'error'
        ? t('admin.manualEntry.athlete.error')
        : status === 'forbidden'
          ? t('admin.manualEntry.athlete.forbidden')
          : status === 'ready' && !results.length
            ? t('admin.manualEntry.athlete.empty', { query: term })
            : ''

  return (
    <div className="admin-sheet__field admin-sheet__field--wide admin-athlete-picker">
      <label className="admin-sheet__label" htmlFor={inputId}>
        {t('admin.manualEntry.athlete.label')}
      </label>
      <div className="admin-athlete-picker__control">
        <Search size={16} aria-hidden className="admin-athlete-picker__icon" />
        <input
          ref={inputRef}
          id={inputId}
          type="search"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          placeholder={t('admin.manualEntry.athlete.placeholder')}
          value={query}
          disabled={disabled}
          onChange={(event) => {
            setQuery(event.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          onKeyDown={onKeyDown}
        />
      </div>
      {showList ? (
        <div className="admin-athlete-picker__popover">
          {results.length ? (
            <ul id={listId} role="listbox" className="admin-athlete-picker__list">
              {results.map((athlete, index) => (
                <li
                  key={athlete.id}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === active}
                  className={`admin-athlete-picker__option${index === active ? ' is-active' : ''}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => choose(athlete)}
                >
                  <strong>{tidyPersonName(athlete.fullName)}</strong>
                  <span>{athleteMeta(athlete, t)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <ul id={listId} role="listbox" className="admin-athlete-picker__list" aria-label={message} />
          )}
          {message ? (
            <p className="admin-athlete-picker__message" role="status">
              {message}
            </p>
          ) : null}
          {allowUnlisted && status === 'ready' && !results.length ? (
            <button
              type="button"
              className="admin-athlete-picker__unlisted"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() =>
                choose({
                  id: null,
                  fullName: tidyPersonName(term),
                  documentId: '',
                  email: '',
                  gym: '',
                })
              }
            >
              {t('admin.manualEntry.athlete.useTyped', { query: tidyPersonName(term) })}
            </button>
          ) : null}
        </div>
      ) : term.length < 2 && !error ? (
        <p className="admin-sheet__help">{t('admin.manualEntry.athlete.hint')}</p>
      ) : null}
      {error ? (
        <p id={errorId} className="admin-sheet__error-text">
          {error}
        </p>
      ) : null}
    </div>
  )
})

function athleteMeta(athlete, t) {
  return [
    athlete.documentId ? t('admin.manualEntry.athlete.document', { value: athlete.documentId }) : '',
    athlete.gym,
    athlete.email,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Cómo entró la plata: tres filas, una sola elección. */
export function ManualPaymentChoice({ value, onChange, canSettle, amountLabel = '' }) {
  const { t } = useI18n()
  const name = useId()
  return (
    <>
      <fieldset className="admin-sheet__choices">
        <legend className="visually-hidden">{t('admin.manualEntry.payment.title')}</legend>
        {MANUAL_PAYMENT_CHOICES.map((choice) => {
          const locked = choice.collected && !canSettle
          const selected = value === choice.id
          return (
            <label
              key={choice.id}
              className={`admin-sheet__choice${selected ? ' is-selected' : ''}${locked ? ' is-disabled' : ''}`}
            >
              <input
                type="radio"
                name={name}
                value={choice.id}
                checked={selected}
                disabled={locked}
                onChange={() => onChange(choice.id)}
              />
              <span className="admin-sheet__choice-title">
                {t(`admin.manualEntry.payment.${choice.id}`)}
              </span>
              {amountLabel && selected ? (
                <span className="admin-sheet__choice-meta">{amountLabel}</span>
              ) : null}
              <span className="admin-sheet__choice-hint">
                {t(`admin.manualEntry.payment.${choice.id}Hint`)}
              </span>
            </label>
          )
        })}
      </fieldset>
      {!canSettle ? (
        <p className="admin-sheet__help">{t('admin.manualEntry.payment.noApprove')}</p>
      ) : null}
    </>
  )
}

/** Motivo obligatorio: queda en las observaciones y en la auditoría. */
export function ManualReasonField({ value, onChange, error = '', disabled = false }) {
  const { t } = useI18n()
  const id = useId()
  const hintId = useId()
  const errorId = useId()
  return (
    <div className="admin-sheet__field admin-sheet__field--wide">
      <label className="admin-sheet__label" htmlFor={id}>
        {t('admin.manualEntry.reason.label')}
      </label>
      <textarea
        id={id}
        rows={2}
        maxLength={500}
        value={value}
        disabled={disabled}
        placeholder={t('admin.manualEntry.reason.placeholder')}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${hintId} ${errorId}` : hintId}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={hintId} className="admin-sheet__help">
        {t('admin.manualEntry.reason.hint')}
      </p>
      {error ? (
        <p id={errorId} className="admin-sheet__error-text">
          {error}
        </p>
      ) : null}
    </div>
  )
}

/** Resultado del alta: acreditada o en la cola de validación. */
export function ManualEntryDone({ approved, title, lead, facts }) {
  return (
    <div className="admin-sheet__done" role="status">
      <span className={`admin-sheet__done-mark${approved ? '' : ' is-pending'}`} aria-hidden>
        {approved ? <Check size={22} strokeWidth={2.4} /> : <Clock3 size={22} />}
      </span>
      <h3>{title}</h3>
      <p>{lead}</p>
      <dl className="admin-sheet__facts">
        {facts
          .filter((fact) => fact.value)
          .map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
      </dl>
    </div>
  )
}

