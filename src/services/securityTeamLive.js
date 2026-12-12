/**
 * Equipo de seguridad en vivo — PLU ARG
 *
 * Une tres cosas que el panel ya tiene por separado: las cuentas del equipo, sus
 * zonas (Puerta, Entrada en calor…) y los puestos que el Command Center agrupa
 * por cuenta o dispositivo. El único dato en común es el mail: el puesto del
 * servidor se rotula "Nombre · mail", así que se une por ahí.
 *
 * Solo lee y agrupa. No acredita, no cambia puestos y no inventa cifras: lo que no
 * se pudo unir a una persona del equipo queda aparte, en `unlinked`.
 */

export const STATION_ACTIVE_MS = 5 * 60_000
export const STATION_IDLE_MS = 30 * 60_000

// El servidor rotula el escaneo de dos maneras (`scanActor` en routes/tickets.js):
// "Nombre · mail" y, si la cuenta no tiene un nombre distinto del mail,
// "<uuid>:mail". `:` queda fuera del token para no arrastrar el uuid.
const EMAIL_IN_LABEL_RE = /[^\s·,;:<>()"']+@[^\s·,;:<>()"']+/

/** Estado de un puesto según su último escaneo. No afirma "conectado": no se sabe. */
export function stationState(lastScanAt, serverNow) {
  const age = serverNow - Date.parse(lastScanAt)
  if (!Number.isFinite(age)) return 'silent'
  if (age <= STATION_ACTIVE_MS) return 'active'
  if (age <= STATION_IDLE_MS) return 'idle'
  return 'silent'
}

/** Mail con el que el servidor rotuló el puesto, o vacío si es solo un dispositivo. */
export function stationEmail(station) {
  const found = EMAIL_IN_LABEL_RE.exec(`${station?.label ?? ''} ${station?.station ?? ''}`)
  return found ? found[0].toLowerCase() : ''
}

const STATE_RANK = { active: 0, idle: 1, silent: 2, none: 3 }

function emptyTotals() {
  return { scansToday: 0, admittedToday: 0, offlineToday: 0, activeNow: 0 }
}

function addPerson(totals, person) {
  totals.scansToday += person.scansToday
  totals.admittedToday += person.admittedToday
  totals.offlineToday += person.offlineToday
  if (person.state === 'active') totals.activeNow += 1
}

/**
 * @param {{ users?: object[], zones?: object[], stations?: object[], serverNow?: number }} input
 */
export function buildTeamLive({ users = [], zones = [], stations = [], serverNow = Date.now() }) {
  const byEmail = new Map()
  const unlinked = []

  for (const station of stations) {
    const email = stationEmail(station)
    if (!email) {
      unlinked.push(station)
      continue
    }
    const bucket = byEmail.get(email) ?? []
    bucket.push(station)
    byEmail.set(email, bucket)
  }

  const teamEmails = new Set(users.map((user) => String(user.email ?? '').toLowerCase()))
  for (const [email, bucket] of byEmail) {
    if (!teamEmails.has(email)) unlinked.push(...bucket)
  }

  const people = users.map((user) => {
    const own = byEmail.get(String(user.email ?? '').toLowerCase()) ?? []
    const latest = own.reduce(
      (best, station) =>
        !best || Date.parse(station.lastScanAt) > Date.parse(best.lastScanAt) ? station : best,
      null,
    )
    return {
      user,
      enabled: user.status === 'active',
      state: latest ? stationState(latest.lastScanAt, serverNow) : 'none',
      lastScanAt: latest?.lastScanAt ?? null,
      gate: latest?.gate ?? null,
      scansLast15: own.reduce((sum, station) => sum + (station.scansLast15 ?? 0), 0),
      // Ingresos de los últimos 15 min (20280128150000); null con la función
      // anterior, para no mostrar un cero inventado.
      admittedLast15: own.some((station) => Number.isFinite(station.admittedLast15))
        ? own.reduce((sum, station) => sum + (station.admittedLast15 ?? 0), 0)
        : null,
      scansToday: own.reduce((sum, station) => sum + (station.scansToday ?? 0), 0),
      admittedToday: own.reduce((sum, station) => sum + (station.admittedToday ?? 0), 0),
      offlineToday: own.reduce((sum, station) => sum + (station.offlineToday ?? 0), 0),
    }
  })

  people.sort(
    (a, b) =>
      Number(b.enabled) - Number(a.enabled) ||
      STATE_RANK[a.state] - STATE_RANK[b.state] ||
      b.admittedToday - a.admittedToday ||
      String(a.user.name ?? '').localeCompare(String(b.user.name ?? '')),
  )

  const buildGroup = (members) => {
    const totals = emptyTotals()
    members.forEach((person) => addPerson(totals, person))
    return { members, ...totals }
  }

  const zoneGroups = zones.map((zone) => ({
    zone,
    ...buildGroup(people.filter((person) => person.user.securityZoneId === zone.id)),
  }))
  const knownZoneIds = new Set(zones.map((zone) => zone.id))
  const withoutZone = buildGroup(
    people.filter((person) => !person.user.securityZoneId || !knownZoneIds.has(person.user.securityZoneId)),
  )

  const unlinkedAdmitted = unlinked.reduce((sum, station) => sum + (station.admittedToday ?? 0), 0)
  const totals = emptyTotals()
  people.forEach((person) => addPerson(totals, person))
  totals.admittedToday += unlinkedAdmitted
  totals.scansToday += unlinked.reduce((sum, station) => sum + (station.scansToday ?? 0), 0)

  return {
    people,
    zones: zoneGroups,
    withoutZone,
    unlinked,
    totals: {
      ...totals,
      team: users.length,
      enabled: people.filter((person) => person.enabled).length,
    },
  }
}
