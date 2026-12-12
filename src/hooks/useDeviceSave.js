import { useCallback, useRef, useState } from 'react'
import { saveToDevice } from '../services/saveToDeviceService.js'
import { reportClientError } from '../lib/clientErrorReporter.js'

/**
 * Guardar en el teléfono una pieza que se arma en el momento (credencial,
 * entrada, card de socio), con el mínimo de espera y en el lugar correcto:
 * Fotos en iPhone, Descargas/Galería en Android, descarga en computadora
 * (ver saveToDeviceService).
 *
 * - `prime(key, build)`: empieza a armar el archivo en cuanto hay intención
 *   (dedo apoyado, mouse encima, foco). Desde ahí hasta el clic pasan
 *   100–300 ms que ya cuentan.
 * - `save(key, build)`: si el archivo ya está, la hoja de iOS se abre en el
 *   mismo toque (es lo que exige Safari). Si todavía se estaba armando y iOS
 *   rechaza la hoja por tiempo, el estado pasa a `ready`: la pantalla pide un
 *   segundo toque, que ya no espera nada.
 * - El archivo queda guardado por `key` (qué pieza y con qué datos): tocar
 *   otra vez no lo vuelve a generar.
 *
 * `build` devuelve `{ blob, filename }`.
 */
export function useDeviceSave() {
  const [state, setState] = useState('idle')
  const readyRef = useRef(null)
  const pendingRef = useRef(null)

  const prime = useCallback((key, build) => {
    if (readyRef.current?.key === key) return Promise.resolve(readyRef.current.file)
    if (pendingRef.current?.key === key) return pendingRef.current.promise
    const promise = Promise.resolve()
      .then(build)
      .then(
        (file) => {
          if (pendingRef.current?.promise === promise) {
            readyRef.current = { key, file }
            pendingRef.current = null
          }
          return file
        },
        (error) => {
          if (pendingRef.current?.promise === promise) pendingRef.current = null
          throw error
        },
      )
    pendingRef.current = { key, promise }
    // Una preparación que falla sola (sin que nadie haya tocado) no rompe nada:
    // el clic la vuelve a intentar y ahí sí muestra el error.
    promise.catch(() => {})
    return promise
  }, [])

  const finish = useCallback((result) => {
    setState(result.outcome === 'needs-gesture' ? 'ready' : 'idle')
    return result
  }, [])

  const save = useCallback(
    (key, build) => {
      const ready = readyRef.current?.key === key ? readyRef.current.file : null
      if (ready) {
        // Sin nada asíncrono antes: la hoja de iOS se abre dentro del toque.
        return saveToDevice(ready, { retryOnGesture: true }).then(finish, (error) => {
          setState('error')
          // Nunca la `key`: lleva ids y el texto del QR.
          reportClientError(error, { action: 'device-save' })
          throw error
        })
      }
      setState('busy')
      return prime(key, build)
        .then((file) => saveToDevice(file, { retryOnGesture: true }))
        .then(finish, (error) => {
          setState('error')
          reportClientError(error, { action: 'device-save' })
          throw error
        })
    },
    [finish, prime],
  )

  const reset = useCallback(() => setState('idle'), [])

  return { state, prime, save, reset }
}
