import GateGuide from './GateGuide.jsx'

/**
 * "Cómo entrar a competir": videos para el atleta con credencial. Cuentan lo
 * mismo que el tutorial del puesto de Seguridad, del lado de la fila: cómo
 * mostrar el QR, qué ve seguridad, el código para dictar, la entrada en
 * calor, sin señal y adónde ir si no pasa. Los graba
 * `scripts/record-athlete-tutorial.mjs`.
 */
export const ATHLETE_GUIDE_CHAPTERS = Object.freeze([
  { id: 'comoFunciona', file: 'como-funciona' },
  { id: 'mostrar', file: 'mostrar' },
  { id: 'seguridad', file: 'seguridad' },
  { id: 'codigo', file: 'codigo' },
  { id: 'calor', file: 'calor' },
  { id: 'sinSenal', file: 'sin-senal' },
  { id: 'noPasa', file: 'no-pasa' },
])

export default function AthleteGateGuide() {
  return (
    <GateGuide
      chapters={ATHLETE_GUIDE_CHAPTERS}
      videoBase="/tutorials/atleta"
      copyKey="athleteGuide"
      watchedKey="plu:athlete-guide:watched"
    />
  )
}
