import { useEffect, useId, useRef, useState } from 'react'
import { Check, PencilLine } from 'lucide-react'
import Button from '../../components/ui/Button.jsx'
import { useMembershipShirtCopy } from '../../hooks/useMembershipShirtCopy.js'
import { formatShortStamp } from '../../lib/format.js'
import {
  fetchMyMembershipShirts,
  isStaleMembershipShirtError,
  isUnconfirmedMembershipShirtError,
  membershipShirtErrorMessage,
  replaceMembershipShirt,
  saveMyMembershipShirt,
} from '../../services/membershipShirtService.js'
import { MEMBERSHIP_SHIRT_SIZES } from '../../../shared/membershipShirt.js'
import '../../styles/components/membership-shirt.css'

function ShirtRow({ shirt, multiple, onSaved, onStale }) {
  const { locale, t } = useMembershipShirtCopy()
  const groupId = useId()
  const [draft, setDraft] = useState(shirt.size ?? '')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const formRef = useRef(null)
  const changeRef = useRef(null)
  const stateRef = useRef(null)
  const moveFocus = useRef(false)
  const saving = useRef(false)

  const delivered = Boolean(shirt.deliveredAt)
  const open = !delivered && (!shirt.size || editing)
  const title = multiple ? `${t('account.title')} · ${shirt.season}` : t('account.title')
  const leadKey = delivered ? 'leadDelivered' : shirt.size ? 'leadSaved' : 'lead'

  // El control que tenía el foco desaparece al abrir o cerrar el selector.
  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    if (open) formRef.current?.querySelector('input:checked')?.focus()
    else (changeRef.current ?? stateRef.current)?.focus()
  }, [open])

  function toggle(next) {
    moveFocus.current = true
    setDraft(shirt.size ?? '')
    setError(null)
    setEditing(next)
  }

  async function submit(event) {
    event.preventDefault()
    if (!draft || draft === shirt.size || saving.current) return
    saving.current = true
    setBusy(true)
    setError(null)
    try {
      const saved = await saveMyMembershipShirt({ season: shirt.season, size: draft })
      moveFocus.current = true
      setEditing(false)
      onSaved(saved)
    } catch (saveError) {
      const message = membershipShirtErrorMessage(saveError, t, 'account.saveError')
      if (isStaleMembershipShirtError(saveError)) {
        setError({ message, conflict: true })
        moveFocus.current = true
        onStale(shirt.season, message)
      } else {
        setError({ message, conflict: false })
        if (isUnconfirmedMembershipShirtError(saveError)) onStale(null, '')
      }
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return (
    <section className="membership-shirt" aria-labelledby={`${groupId}-title`}>
      <div className="membership-shirt__copy">
        <h3 id={`${groupId}-title`} className="membership-shirt__title">
          {title}
        </h3>
        <p className="membership-shirt__lead">
          {t(`account.${leadKey}`, { season: shirt.season })}
        </p>
        <p ref={stateRef} tabIndex={-1} className="membership-shirt__state" role="status">
          {shirt.size && !open ? (
            <>
              <Check size={16} aria-hidden />
              {delivered
                ? t('account.delivered', {
                    size: shirt.size,
                    date: formatShortStamp(shirt.deliveredAt, locale),
                  })
                : t('account.saved', { size: shirt.size })}
            </>
          ) : null}
        </p>
      </div>

      {shirt.size && !delivered && !open ? (
        <Button
          ref={changeRef}
          variant="outline"
          className="membership-shirt__change"
          onClick={() => toggle(true)}
        >
          <PencilLine size={16} aria-hidden />
          {t('account.change')}
        </Button>
      ) : null}

      {open ? (
        <form ref={formRef} className="membership-shirt__form" onSubmit={submit}>
          <fieldset className="membership-shirt__fieldset" disabled={busy}>
            <legend className="visually-hidden">{t('account.sizeLegend')}</legend>
            <div className="membership-shirt__sizes">
              {MEMBERSHIP_SHIRT_SIZES.map((size) => (
                <label key={size} className="membership-shirt__size">
                  <input
                    type="radio"
                    className="visually-hidden"
                    name={groupId}
                    value={size}
                    checked={draft === size}
                    onChange={() => {
                      setDraft(size)
                      setError(null)
                    }}
                  />
                  <span>{size}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="membership-shirt__actions">
            <Button
              type="submit"
              disabled={busy || !draft || draft === shirt.size}
              aria-busy={busy}
            >
              {busy ? t('account.saving') : t('account.save')}
            </Button>
            {shirt.size ? (
              <Button variant="ghost" disabled={busy} onClick={() => toggle(false)}>
                {t('account.cancel')}
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}

      {/* Un corte de red deja de importar si al releer el talle quedó guardado. */}
      {error && (error.conflict || (open && draft !== shirt.size)) ? (
        <p className="membership-shirt__error" role="alert">
          {error.message}
        </p>
      ) : null}
    </section>
  )
}

/** Remera sin cargo del afiliado: una fila por temporada con derecho. */
export default function MembershipShirtSection({ cacheKey }) {
  const { t } = useMembershipShirtCopy()
  const [shirts, setShirts] = useState([])
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [stale, setStale] = useState(null)

  useEffect(() => {
    let cancelled = false
    setFailed(false)
    fetchMyMembershipShirts(cacheKey, { force: reload > 0 }).then(
      (next) => {
        if (!cancelled) setShirts(next)
      },
      () => {
        if (!cancelled) setFailed(true)
      },
    )
    return () => {
      cancelled = true
    }
  }, [cacheKey, reload])

  const refresh = () => setReload((count) => count + 1)

  if (failed && shirts.length === 0) {
    return (
      <div className="membership-shirt membership-shirts" data-account-shirt tabIndex={-1}>
        <p className="membership-shirt__lead" role="status">
          {t('account.loadError')}
        </p>
        <Button variant="outline" className="membership-shirt__change" onClick={refresh}>
          {t('account.retry')}
        </Button>
      </div>
    )
  }
  // La temporada dejó de estar habilitada mientras se editaba: el motivo queda.
  const orphan = stale && !shirts.some((shirt) => shirt.season === stale.season) ? stale : null
  if (shirts.length === 0 && !orphan) return null

  return (
    <div className="membership-shirts" data-account-shirt tabIndex={-1}>
      {orphan ? (
        <div className="membership-shirt">
          <p className="membership-shirt__error" role="alert">
            {orphan.message}
          </p>
        </div>
      ) : null}
      {shirts.map((shirt) => (
        <ShirtRow
          key={shirt.season}
          shirt={shirt}
          multiple={shirts.length > 1}
          onSaved={(saved) => {
            setStale(null)
            setShirts((current) => replaceMembershipShirt(current, saved))
          }}
          onStale={(season, message) => {
            setStale(season ? { season, message } : null)
            refresh()
          }}
        />
      ))}
    </div>
  )
}
