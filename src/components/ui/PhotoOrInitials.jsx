import { useState } from 'react'

/**
 * Retrato con respaldo: si la foto no carga (404, sesión vencida, sin señal)
 * muestra el respaldo (las iniciales) en lugar del ícono de imagen rota o de
 * un círculo vacío. Si cambia la URL, vuelve a intentar.
 *
 * @param {{ src?: string|null, fallback: import('react').ReactNode, className?: string }} props
 */
export default function PhotoOrInitials({ src, fallback, className }) {
  const [failedSrc, setFailedSrc] = useState(null)
  if (!src || failedSrc === src) return fallback
  return <img src={src} alt="" className={className} onError={() => setFailedSrc(src)} />
}
