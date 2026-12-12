import { useEffect, useId, useMemo, useState } from 'react'
import { Flame } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatScheduleDate } from '../../lib/eventSchedule.js'
import {
  grantWarmupPass,
  listWarmupPasses,
  pendingCandidates,
  revokeWarmupPass,
  searchWarmupPassCandidates,
  WARMUP_SEARCH_MIN,
} from '../../services/warmupPassService.js'
import '../../styles/pages/admin-event-warmup-passes.css'

const SEARCH_DELAY_MS = 250

/**
 * Habilitados de la entrada en calor del evento.
 *
 * La regla normal (compite ese día, o entrena a alguien que compite) cubre a
 * casi todos. Esto es la excepción explícita: la organización habilita a una
 * persona y su credencial de competidor abre la entrada en calor todos los
 * días. Los teléfonos de la puerta la reciben en la próxima sincronización.
 */
export default function AdminEventWarmupPasses({ eventSlug }) {
  const { t, locale } = useI18n()
  const titleId = useId()
  const searchId = useId()
  const noteId = useId()
  const [passes, setPasses] = useState(null)
  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')
  const [candidates, setCandidates] = useState([])
  const [searching, setSearching] = useState(false)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    listWarmupPasses(eventSlug, { signal: controller.signal })
      .then(setPasses)
      .catch((reason) => {
        if (controller.signal.aborted) return
        setPasses([])
        setError(reason?.message || t('admin.warmupPasses.loadError'))
      })
    return () => controller.abort()
  }, [eventSlug, t])

  const term = query.trim()
  useEffect(() => {
    if (term.length < WARMUP_SEARCH_MIN) {
      setCandidates([])
      setSearching(false)
      return undefined
    }
    const controller = new AbortController()
    setSearching(true)
    const timer = setTimeout(() => {
      searchWarmupPassCandidates(eventSlug, term, { signal: controller.signal })
        .then((found) => {
          setCandidates(found)
          setSearching(false)
        })
        .catch(() => {
          if (!controller.signal.aborted) setSearching(false)
        })
    }, SEARCH_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [eventSlug, term])

  const visibleCandidates = useMemo(
    () => pendingCandidates(candidates, passes ?? []),
    [candidates, passes],
  )

  const dayText = (value) =>
    value
      ? t('admin.warmupPasses.competes', { day: formatScheduleDate({ dayDate: value }, locale) || value })
      : t('admin.warmupPasses.noDay')

  async function run(athleteId, action, successKey, name) {
    setBusyId(athleteId)
    setError('')
    setNotice('')
    try {
      setPasses(await action())
      setNotice(t(successKey, { name: name || '—' }))
      return true
    } catch (reason) {
      setError(reason?.message || t('admin.warmupPasses.saveError'))
      return false
    } finally {
      setBusyId('')
    }
  }

  async function handleGrant(candidate) {
    const ok = await run(
      candidate.athleteId,
      () => grantWarmupPass(eventSlug, candidate.athleteId, note),
      'admin.warmupPasses.granted',
      candidate.name,
    )
    if (ok) {
      setQuery('')
      setNote('')
    }
  }

  function handleRevoke(pass) {
    void run(
      pass.athleteId,
      () => revokeWarmupPass(eventSlug, pass.athleteId),
      'admin.warmupPasses.revoked',
      pass.name,
    )
  }

  return (
    <section className="admin-warmup-passes" aria-labelledby={titleId}>
      <header className="admin-warmup-passes__head">
        <span className="admin-warmup-passes__icon" aria-hidden>
          <Flame size={16} />
        </span>
        <div>
          <h3 id={titleId}>{t('admin.warmupPasses.title')}</h3>
          <p>{t('admin.warmupPasses.lead')}</p>
        </div>
      </header>

      {passes === null ? (
        <p className="admin-warmup-passes__empty" aria-busy="true">
          {t('admin.warmupPasses.loading')}
        </p>
      ) : passes.length === 0 ? (
        <p className="admin-warmup-passes__empty">{t('admin.warmupPasses.empty')}</p>
      ) : (
        <ul className="admin-warmup-passes__list">
          {passes.map((pass) => (
            <li key={pass.athleteId}>
              <span className="admin-warmup-passes__who">
                <strong>{pass.name || '—'}</strong>
                <small>
                  {dayText(pass.competesDay)}
                  {pass.note ? ` · ${pass.note}` : ''}
                </small>
                {pass.confirmed === false ? (
                  <small className="admin-warmup-passes__warn">{t('admin.warmupPasses.notConfirmed')}</small>
                ) : null}
              </span>
              <button
                type="button"
                className="admin-warmup-passes__action"
                disabled={Boolean(busyId)}
                aria-label={t('admin.warmupPasses.revokeFor', { name: pass.name || '—' })}
                onClick={() => handleRevoke(pass)}
              >
                {busyId === pass.athleteId ? t('admin.warmupPasses.working') : t('admin.warmupPasses.revoke')}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="admin-warmup-passes__add">
        <h4>{t('admin.warmupPasses.addTitle')}</h4>
        <div className="admin-warmup-passes__fields">
          <label htmlFor={searchId}>
            <span>{t('admin.warmupPasses.searchLabel')}</span>
            <input
              id={searchId}
              type="search"
              value={query}
              autoComplete="off"
              spellCheck={false}
              placeholder={t('admin.warmupPasses.searchPlaceholder')}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <label htmlFor={noteId}>
            <span>{t('admin.warmupPasses.noteLabel')}</span>
            <input
              id={noteId}
              type="text"
              value={note}
              maxLength={200}
              placeholder={t('admin.warmupPasses.notePlaceholder')}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </div>

        {term.length >= WARMUP_SEARCH_MIN ? (
          <div className="admin-warmup-passes__results" aria-live="polite">
            {searching ? (
              <p className="admin-warmup-passes__empty">{t('admin.warmupPasses.searching')}</p>
            ) : visibleCandidates.length === 0 ? (
              <p className="admin-warmup-passes__empty">{t('admin.warmupPasses.noResults')}</p>
            ) : (
              <ul className="admin-warmup-passes__list">
                {visibleCandidates.map((candidate) => (
                  <li key={candidate.athleteId}>
                    <span className="admin-warmup-passes__who">
                      <strong>{candidate.name || '—'}</strong>
                      <small>{dayText(candidate.competesDay)}</small>
                    </span>
                    <button
                      type="button"
                      className="admin-warmup-passes__action admin-warmup-passes__action--primary"
                      disabled={Boolean(busyId)}
                      aria-label={t('admin.warmupPasses.grantFor', { name: candidate.name || '—' })}
                      onClick={() => void handleGrant(candidate)}
                    >
                      {busyId === candidate.athleteId ? t('admin.warmupPasses.working') : t('admin.warmupPasses.grant')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </div>

      {error ? (
        <p className="admin-warmup-passes__notice admin-warmup-passes__notice--error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="admin-warmup-passes__notice" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  )
}
