import { useEffect, useState } from 'react'
import { fetchMyDoorCode } from '../services/athleteApi.js'
import { normalizeGateCode } from '../lib/ticketGateCode.js'

/**
 * El XXX-XXX de la credencial del titular: lo que se le dicta a Seguridad si
 * el QR no se lee (20280112100000). Se pide de nuevo cuando cambia el token
 * del QR, porque rotar el QR rota también el código.
 *
 * @param {string | null | undefined} credentialToken El token que va en el QR.
 * @returns {string | null} `ABC-DEF`, o null mientras llega / si no existe.
 */
export function useAthleteDoorCode(credentialToken) {
  const [state, setState] = useState({ token: null, code: null })

  useEffect(() => {
    if (!credentialToken) return undefined
    let cancelled = false
    fetchMyDoorCode()
      .then((code) => {
        if (!cancelled) setState({ token: credentialToken, code: normalizeGateCode(code) })
      })
      .catch(() => {
        // Sin código (base sin la migración, red caída): la credencial sigue
        // con el QR y el número de socio. No es un error para mostrar.
        if (!cancelled) setState({ token: credentialToken, code: null })
      })
    return () => {
      cancelled = true
    }
  }, [credentialToken])

  // Un código de otro token (recién rotado) no se muestra ni un render.
  return credentialToken && state.token === credentialToken ? state.code : null
}
