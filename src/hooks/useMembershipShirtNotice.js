import { useEffect, useMemo, useState } from 'react'
import {
  fetchMyMembershipShirts,
  membershipShirtAccessKey,
  pendingMembershipShirtSeasons,
  subscribeMembershipShirts,
} from '../services/membershipShirtService.js'

const EMPTY = { key: '', shirts: [] }

/**
 * Temporadas en las que el afiliado todavía no eligió su talle: de acá sale el
 * aviso de la campana, el menú y el inicio de la cuenta. No se guarda en la
 * base: aparece solo para quien tiene derecho y se va al elegir.
 * Usa la misma clave que la ficha de Afiliación, así comparten el pedido.
 */
export function useMembershipShirtNotice({ session, memberships, enabled = true }) {
  const athleteId = enabled && session?.role === 'athlete_plu' ? (session.athleteId ?? '') : ''
  const key = useMemo(() => {
    if (!athleteId) return ''
    const access = membershipShirtAccessKey(
      (memberships ?? []).filter((membership) => membership?.athleteId === athleteId),
    )
    return access ? `${athleteId}:${access}` : ''
  }, [athleteId, memberships])
  const [state, setState] = useState(EMPTY)

  useEffect(() => {
    if (!key) return undefined
    let cancelled = false
    const settle = (shirts) => {
      if (!cancelled) setState({ key, shirts })
    }
    const unsubscribe = subscribeMembershipShirts((update) => {
      setState((current) => ({ key, shirts: update(current.key === key ? current.shirts : []) }))
    })
    // Sin respuesta no hay aviso: la ficha de Afiliación ya ofrece reintentar.
    fetchMyMembershipShirts(key).then(settle, () => {})
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [key])

  return useMemo(
    () => (key && state.key === key ? pendingMembershipShirtSeasons(state.shirts) : EMPTY.shirts),
    [key, state],
  )
}
