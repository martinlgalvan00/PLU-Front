/**
 * Opciones de `scripts/guest-passes/issue.mjs`: sin base ni navegador, para
 * poder probarlas (`tests/guestPassesScript.test.js`).
 */
import { parseGuestList } from '../../src/services/guestListService.js'

export const DEFAULT_LABEL = 'Invitado especial'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const USAGE = `Uso:
  node scripts/guest-passes/issue.mjs --event <slug> --type <ticket_type_id> [invitados] [opciones]

Invitados (uno o más):
  --guest "Nombre Apellido, 12345678[, mail@x.com]"   se repite por persona
  --file invitados.csv                                 una persona por renglón, como la planilla del panel

Opciones:
  --label "Invitado especial"   lo que ve Seguridad al escanear y el rótulo en Eventos → Invitados
  --out <carpeta>               dónde dejar los PDF (por defecto: tmp/guest-passes/<evento>, fuera de git)
  --actor "Nombre"              quién emite, para la auditoría (por defecto: el usuario del sistema)
  --list-types                  muestra los tipos de entrada del evento y sale
  --confirm                     escribe en la base. Sin esto es un ensayo.

Va contra la base del .env (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY): en este repo, PRODUCCIÓN.
No manda mails.`

/**
 * @param {string[]} argv
 * @param {{ readFile?: (path: string) => string }} [io]
 */
export function parseIssueArgs(argv, { readFile } = {}) {
  const value = (name) => {
    const index = argv.indexOf(`--${name}`)
    if (index < 0) return undefined
    const next = argv[index + 1]
    return next && !next.startsWith('--') ? next : ''
  }
  const errors = []
  const event = value('event') ?? ''
  const type = value('type') ?? ''
  const listTypes = argv.includes('--list-types')
  if (!event) errors.push('Falta --event <slug>.')
  if (!listTypes) {
    if (!type) errors.push('Falta --type <ticket_type_id> (usá --list-types para verlos).')
    else if (!UUID_RE.test(type)) errors.push(`--type no es un id válido: "${type}".`)
  }

  const lines = []
  argv.forEach((arg, index) => {
    if (arg === '--guest' && argv[index + 1]) lines.push(argv[index + 1])
  })
  const file = value('file')
  if (file) {
    if (!readFile) errors.push('No se puede leer --file en este contexto.')
    else lines.push(readFile(file))
  }
  const parsed = parseGuestList(lines.join('\n'))
  for (const item of parsed.invalid) {
    errors.push(`Invitado inválido (${item.reason}): "${item.value}"`)
  }
  if (!listTypes && parsed.guests.length === 0) errors.push('Faltan invitados: --guest o --file.')

  return {
    event,
    type,
    listTypes,
    guests: parsed.guests.map(({ fullName, dni, email }) => ({ fullName, dni, email: email || '' })),
    label: (value('label') || DEFAULT_LABEL).trim().slice(0, 60),
    out: value('out') || '',
    actor: value('actor') || '',
    confirm: argv.includes('--confirm'),
    errors,
  }
}

/**
 * Fecha del encabezado del PDF con las jornadas del pase ("12 y 13 dic"): el
 * evento puede arrancar antes (pesaje) que el día en que entra el público.
 * @param {{ date?: string | null }[]} days
 */
export function headerDateFromDays(days, locale = 'es') {
  const dates = [...new Set((days ?? []).map((day) => day?.date).filter(Boolean))].sort()
  if (!dates.length) return ''
  const tag = locale === 'en' ? 'en-US' : 'es-AR'
  const fmt = (iso, options) =>
    new Date(`${iso}T15:00:00Z`)
      .toLocaleDateString(tag, { timeZone: 'America/Argentina/Buenos_Aires', ...options })
      .replace('.', '')
  const first = dates[0]
  const last = dates.at(-1)
  const join = locale === 'en' ? ' & ' : ' y '
  if (first === last) return fmt(first, { day: 'numeric', month: 'short' })
  if (first.slice(0, 7) === last.slice(0, 7) && locale !== 'en') {
    return `${fmt(first, { day: 'numeric' })}${join}${fmt(last, { day: 'numeric', month: 'short' })}`
  }
  return `${fmt(first, { day: 'numeric', month: 'short' })}${join}${fmt(last, { day: 'numeric', month: 'short' })}`
}

/** Portada pública del evento, igual que `withLogoUrls` en server/routes/events.js. */
export function eventHeroPath(event) {
  return event?.rules?.landing?.slots?.heroImagePath ?? null
}
