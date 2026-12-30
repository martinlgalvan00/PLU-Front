import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, FileDown, FileSpreadsheet, FileText, Mail, X } from 'lucide-react'
import Button from '../ui/Button.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { notifyError, notifySuccess, notifyWarning } from '../../lib/adminToast.js'
import {
  copyPeopleEmails,
  countPeople,
  downloadPeople,
  readPeopleSetup,
  savePeopleSetup,
} from '../../services/peopleExportService.js'
import {
  eventGroup,
  isEventGroup,
  PEOPLE_FIELD_CATEGORIES,
  PEOPLE_FIELD_PRESETS,
  PEOPLE_GROUPABLE_FIELDS,
  PEOPLE_GROUPS,
  PEOPLE_NAME_FIELD,
  PEOPLE_TITLE_MAX,
  peopleFieldLabel,
  peopleGroupLabel,
  resolvePeopleLayout,
} from '../../../shared/peopleExport.js'
import '../../styles/pages/admin-people-export.css'

const COUNT_DELAY_MS = 350
const FORMATS = [
  ['pdf', FileDown, 'gold'],
  ['xlsx', FileSpreadsheet, 'ghost'],
  ['csv', FileText, 'ghost'],
]
const NO_EVENTS = []

const toggle = (list, item) =>
  list.includes(item) ? list.filter((entry) => entry !== item) : [...list, item]

/** Exportador a medida: a quiénes, qué datos, en qué orden y en qué formato. */
export default function PeopleExportBuilder({ events = NO_EVENTS, onExported }) {
  const { locale, t: translate } = useI18n()
  const t = (key, vars) => translate(`admin.exportsCenter.people.${key}`, vars)
  const eventOptions = events.filter((event) => event.slug)
  const [setup, setSetup] = useState(() => {
    const stored = readPeopleSetup()
    // Un evento que ya no está en la lista no se puede ver ni destildar.
    const known = new Set(eventOptions.map((event) => eventGroup(event.slug)))
    const groups = stored.groups.filter((group) => !isEventGroup(group) || known.has(group))
    return { ...stored, groups: groups.length ? groups : ['members'] }
  })
  const [title, setTitle] = useState('')
  const [count, setCount] = useState({ status: 'loading', total: null })
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState('')
  const listRef = useRef(null)
  const refocus = useRef(null)
  const { groups, match, fields, groupBy } = setup
  const groupsKey = [...groups].sort().join('|')
  const update = (changes) => setSetup((current) => ({ ...current, ...changes }))

  useEffect(() => savePeopleSetup(setup), [setup])

  useEffect(() => {
    if (!groupsKey) return undefined
    const controller = new AbortController()
    setCount({ status: 'loading', total: null })
    const timer = setTimeout(() => {
      countPeople({ groups: groupsKey.split('|'), match }, { signal: controller.signal })
        .then((total) => {
          if (!controller.signal.aborted) setCount({ status: 'ready', total })
        })
        .catch(() => {
          if (!controller.signal.aborted) setCount({ status: 'error', total: null })
        })
    }, COUNT_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [groupsKey, match, attempt])

  // Al mover una fila el foco la sigue; en la punta pasa al otro botón.
  useEffect(() => {
    if (!refocus.current) return
    const { key, direction } = refocus.current
    refocus.current = null
    const buttons = [...listRef.current.querySelectorAll(`[data-field="${key}"] button`)]
    const target = buttons.find((button) => button.dataset.move === direction && !button.disabled)
    ;(target ?? buttons.find((button) => !button.disabled))?.focus()
  }, [fields])

  function move(key, direction) {
    const from = fields.indexOf(key)
    const to = from + (direction === 'up' ? -1 : 1)
    const next = [...fields]
    next.splice(from, 1)
    next.splice(to, 0, key)
    refocus.current = { key, direction }
    update({ fields: next })
  }

  async function run(format) {
    if (busy) return
    setBusy(format)
    try {
      if (format === 'emails') {
        const result = await copyPeopleEmails(setup)
        if (!result.count) notifyWarning(t('empty'))
        else notifySuccess(t(result.copied ? 'copied' : 'savedEmails', { count: result.count }))
      } else {
        const result = await downloadPeople(format, { ...setup, title, locale })
        if (!result.count) notifyWarning(t('empty'))
        else notifySuccess(t('done', { count: result.count }))
      }
      onExported?.()
    } catch (error) {
      notifyError(error?.message ?? translate('admin.exportsCenter.error'))
    } finally {
      setBusy('')
    }
  }

  const chip = (key, label, pressed, onClick) => (
    <button
      key={key}
      type="button"
      className={`admin-exports-center__chip${pressed ? ' is-active' : ''}`}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {label}
    </button>
  )
  const layout = resolvePeopleLayout(fields)
  const canExport = groups.length > 0 && !busy && count.total !== 0
  const activePreset = (preset) =>
    preset.length === fields.length && preset.every((key) => fields.includes(key))

  return (
    <section
      className="admin-exports-center__card admin-exports-center__card--wide people-export"
      aria-labelledby="exp-people-title"
    >
      <header>
        <p className="admin-exports-center__eyebrow">{t('eyebrow')}</p>
        <h2 id="exp-people-title" className="people-export__title">
          {t('title')}
        </h2>
        <p className="admin-exports-center__lead">{t('lead')}</p>
      </header>

      <div className="people-export__body">
        <div className="people-export__choices">
          <fieldset className="people-export__block">
            <legend>{t('who')}</legend>
            <div className="admin-exports-center__presets">
              {[...PEOPLE_GROUPS, ...eventOptions.map((event) => eventGroup(event.slug))].map(
                (group) =>
                  chip(
                    group,
                    peopleGroupLabel(
                      group,
                      locale,
                      Object.fromEntries(eventOptions.map((event) => [event.slug, event.title])),
                    ),
                    groups.includes(group),
                    () => update({ groups: toggle(groups, group) }),
                  ),
              )}
            </div>
            {groups.length > 1 ? (
              <div className="people-export__match" role="radiogroup" aria-label={t('matchAria')}>
                {['any', 'all'].map((value) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name="people-export-match"
                      checked={match === value}
                      onChange={() => update({ match: value })}
                    />
                    {t(value === 'any' ? 'matchAny' : 'matchAll')}
                  </label>
                ))}
              </div>
            ) : null}
          </fieldset>

          <fieldset className="people-export__block">
            <legend>{t('data')}</legend>
            <div
              className="admin-exports-center__presets"
              role="group"
              aria-label={t('presetsAria')}
            >
              {Object.entries(PEOPLE_FIELD_PRESETS).map(([key, preset]) =>
                chip(key, t(`presets.${key}`), activePreset(preset), () =>
                  update({ fields: [...preset] }),
                ),
              )}
            </div>
            <div className="people-export__categories">
              {PEOPLE_FIELD_CATEGORIES.map((category) => (
                <div
                  key={category.key}
                  role="group"
                  aria-labelledby={`people-export-${category.key}`}
                >
                  <p id={`people-export-${category.key}`} className="people-export__category">
                    {t(`categories.${category.key}`)}
                  </p>
                  {category.fields.map((key) => (
                    <label key={key} className="people-export__check">
                      <input
                        type="checkbox"
                        checked={fields.includes(key)}
                        disabled={key === PEOPLE_NAME_FIELD}
                        onChange={() => update({ fields: toggle(fields, key) })}
                      />
                      {peopleFieldLabel(key, locale)}
                    </label>
                  ))}
                </div>
              ))}
            </div>
          </fieldset>
        </div>

        <div className="people-export__output">
          <div>
            <h3 className="people-export__subtitle">{t('order')}</h3>
            <ol ref={listRef} className="people-export__order">
              {fields.map((key, index) => {
                const field = peopleFieldLabel(key, locale)
                const fixed = key === PEOPLE_NAME_FIELD
                return (
                  <li key={key} data-field={key}>
                    <span>{field}</span>
                    {fixed ? (
                      <small>{t('fixed')}</small>
                    ) : (
                      <span className="people-export__moves">
                        <button
                          type="button"
                          data-move="up"
                          aria-label={t('moveUp', { field })}
                          disabled={index <= 1}
                          onClick={() => move(key, 'up')}
                        >
                          <ArrowUp size={14} aria-hidden />
                        </button>
                        <button
                          type="button"
                          data-move="down"
                          aria-label={t('moveDown', { field })}
                          disabled={index === fields.length - 1}
                          onClick={() => move(key, 'down')}
                        >
                          <ArrowDown size={14} aria-hidden />
                        </button>
                        <button
                          type="button"
                          aria-label={t('remove', { field })}
                          onClick={() => update({ fields: toggle(fields, key) })}
                        >
                          <X size={14} aria-hidden />
                        </button>
                      </span>
                    )}
                  </li>
                )
              })}
            </ol>
          </div>

          <label className="admin-exports-center__field">
            <span>{t('groupBy')}</span>
            <select value={groupBy} onChange={(event) => update({ groupBy: event.target.value })}>
              <option value="">{t('noGroup')}</option>
              {PEOPLE_GROUPABLE_FIELDS.map((key) => (
                <option key={key} value={key}>
                  {peopleFieldLabel(key, locale)}
                </option>
              ))}
            </select>
          </label>
          <label className="admin-exports-center__field">
            <span>{t('name')}</span>
            <input
              type="text"
              value={title}
              maxLength={PEOPLE_TITLE_MAX}
              placeholder={t('namePlaceholder')}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>

          <div className="people-export__result">
            <p role="status">
              <strong>
                {groups.length === 0
                  ? t('pickGroup')
                  : count.status === 'ready'
                    ? t('count', { count: count.total })
                    : t(count.status === 'error' ? 'countError' : 'counting')}
              </strong>
              <span>{t(`layout.${layout.kind === 'cards' ? 'cards' : layout.orientation}`)}</span>
            </p>
            {count.status === 'error' && groups.length > 0 ? (
              <Button
                variant="ghost"
                className="btn--small"
                onClick={() => setAttempt((value) => value + 1)}
              >
                {t('retry')}
              </Button>
            ) : null}
            <div className="admin-exports-center__actions">
              {FORMATS.map(([format, Icon, variant]) => (
                <Button
                  key={format}
                  variant={variant}
                  className="btn--small"
                  disabled={!canExport}
                  aria-busy={busy === format || undefined}
                  onClick={() => void run(format)}
                >
                  <Icon size={15} aria-hidden />
                  {busy === format ? translate('admin.exportsCenter.busy') : t(format)}
                </Button>
              ))}
              <Button
                variant="ghost"
                className="btn--small"
                disabled={!canExport}
                aria-busy={busy === 'emails' || undefined}
                onClick={() => void run('emails')}
              >
                <Mail size={15} aria-hidden />
                {t('emails')}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
