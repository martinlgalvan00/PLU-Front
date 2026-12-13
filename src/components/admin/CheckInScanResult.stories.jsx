import { AlertTriangle, Clock, ScanLine, XCircle } from 'lucide-react'
import { expect, fn, userEvent, within } from 'storybook/test'
import '../../styles/pages/admin.css'
import '../../styles/pages/checkin-app.css'
import CheckInScanResult from './CheckInScanResult.jsx'

/**
 * El resultado de un escaneo, que es lo único que mira quien está en la puerta.
 *
 * No tenía historia, así que no había forma de revisarlo sin una cámara y un QR
 * real. Los estados de acá son los que salen de `useCheckInWorkspace`.
 */
export default {
  title: 'Admin/CheckInScanResult',
  component: CheckInScanResult,
  parameters: { layout: 'fullscreen' },
  decorators: [
    // La ruta real (/checkin y el puesto de Seguridad) monta la ficha dentro
    // de .checkin-app, fuera del shell del panel: sin .admin-shell ni
    // admin-minimal, que remapean los estados a monocromo y no son lo que ve
    // la puerta.
    (Story) => (
      <div className="checkin-app" style={{ padding: 20, maxWidth: 640 }}>
        <Story />
      </div>
    ),
  ],
}

const base = {
  canCheckIn: true,
  locale: 'es',
  onDismiss: () => {},
  onScanCheckIn: () => {},
  scanBusy: false,
  redeemBusyId: null,
  redeemError: null,
}

/** Entrada de espectador lista para ingresar. */
export const Espectador = {
  args: {
    ...base,
    scanPersonName: 'Juana Pérez',
    scanPersonDoc: '30111222',
    scanTicketPaid: true,
    scanVerdict: { Icon: ScanLine, tone: 'action' },
    scanResult: {
      kind: 'ticket',
      outcome: 'ready',
      canCheckIn: true,
      status: 'pagada',
      row: {
        id: 'tkt-1',
        type: 'espectador',
        name: 'Juana Pérez',
        document: '30111222',
        ticketTypeName: 'Público general',
        credentialLabel: 'Entrada general',
        credentialScopes: ['gate_tickets'],
        gateCode: 'K4M-7QP',
        status: 'pagada',
        addons: [],
      },
    },
  },
}

/**
 * El caso que motivó todo: la credencial de ENTRENADOR. Mismo nombre y mismo
 * DNI que su credencial de espectador -- lo único que las distingue en la
 * puerta es la credencial.
 */
export const Entrenador = {
  args: {
    ...base,
    scanPersonName: 'Coach Gómez',
    scanPersonDoc: '28999111',
    scanTicketPaid: true,
    scanVerdict: { Icon: ScanLine, tone: 'action' },
    scanResult: {
      kind: 'ticket',
      outcome: 'ready',
      canCheckIn: true,
      status: 'pagada',
      row: {
        id: 'tkt-2',
        type: 'espectador',
        name: 'Coach Gómez',
        document: '28999111',
        ticketTypeName: 'Entrenadores',
        credentialLabel: 'ENTRENADOR',
        credentialScopes: ['athletes_coaches'],
        status: 'pagada',
        addons: [],
      },
    },
  },
}

/** Ya usada: el caso que evita que una entrada circule entre varias personas. */
export const YaUtilizada = {
  args: {
    ...base,
    scanPersonName: 'Coach Gómez',
    scanPersonDoc: '28999111',
    scanTicketPaid: true,
    scanVerdict: { Icon: XCircle, tone: 'danger' },
    scanResult: {
      kind: 'ticket',
      outcome: 'already_used',
      canCheckIn: false,
      status: 'usada',
      row: {
        id: 'tkt-2',
        type: 'espectador',
        name: 'Coach Gómez',
        document: '28999111',
        ticketTypeName: 'Entrenadores',
        credentialLabel: 'ENTRENADOR',
        credentialScopes: ['athletes_coaches'],
        gateCode: 'N8R-3WK',
        status: 'usada',
        checkedInAt: '2026-11-02T14:05:00.000Z',
        checkedInGate: 'Puerta general',
        addons: [],
      },
    },
  },
}

/**
 * Vencida: el motivo tiene que leerse pegado a la decisión, no enterrado
 * entre el resto de los metadatos de la entrada.
 */
export const Vencida = {
  args: {
    ...base,
    scanPersonName: 'Juana Pérez',
    scanPersonDoc: '30111222',
    scanTicketPaid: true,
    scanVerdict: { Icon: XCircle, tone: 'danger' },
    scanResult: {
      kind: 'ticket',
      outcome: 'expired',
      canCheckIn: false,
      status: 'pagada',
      row: {
        id: 'tkt-3',
        type: 'espectador',
        name: 'Juana Pérez',
        document: '30111222',
        ticketTypeName: 'Público general — Día 1',
        credentialLabel: 'Entrada general',
        credentialScopes: ['gate_tickets'],
        status: 'pagada',
        addons: [],
        validFrom: '2026-08-15T03:00:00.000Z',
        validUntil: '2026-08-16T03:00:00.000Z',
      },
    },
  },
}

// Fechas relativas: la jornada de ayer (Argentina, UTC-3). Con fechas fijas la
// historia deja de ser "vencida ayer" con el paso del tiempo.
const DAY_MS = 86_400_000
function yesterdayAt(hour) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(
    new Date(Date.now() - DAY_MS),
  )
  return new Date(`${day}T${String(hour).padStart(2, '0')}:00:00.000-03:00`).toISOString()
}

const usedYesterday = {
  kind: 'ticket',
  outcome: 'expired',
  canCheckIn: false,
  status: 'pagada',
  qrToken: 'qr-coach-1',
  ticket: { id: 'ticket-coach-1', status: 'pagada' },
  row: {
    id: 'tkt-coach-1',
    ticketId: 'ticket-coach-1',
    type: 'espectador',
    name: 'Coach Ficticio',
    document: '28999111',
    ticketTypeName: 'ENTRENADOR 1 DÍA',
    credentialLabel: 'Espectador',
    credentialScopes: ['gate_tickets'],
    status: 'pagada',
    addons: [],
    validFrom: yesterdayAt(8),
    validUntil: yesterdayAt(23),
  },
}

/**
 * Pase de 1 día usado ayer, para el Administrador de Seguridad: además de
 * forzar este ingreso, «Habilitar para hoy» deja la misma entrada vigente
 * hasta las 23:59 (con motivo, en la auditoría) sin reemitir el QR.
 */
export const VencidaHabilitarParaHoy = {
  args: {
    ...base,
    canForceCheckIn: true,
    canEnableToday: true,
    onEnableToday: fn(async () => {}),
    onForceCheckIn: fn(async () => {}),
    scanPersonName: 'Coach Ficticio',
    scanPersonDoc: '28999111',
    scanTicketPaid: true,
    scanVerdict: { Icon: XCircle, tone: 'danger' },
    scanResult: usedYesterday,
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Habilitar para hoy' }))
    await userEvent.type(canvas.getByLabelText('Motivo'), 'Pase de 1 día usado ayer')
    await userEvent.click(canvas.getByRole('button', { name: 'Habilitar hasta las 23:59' }))
    await expect(args.onEnableToday).toHaveBeenCalledWith('Pase de 1 día usado ayer')
  },
}

/**
 * Ya habilitada: la tarjeta deja el rojo de "no pasa" y queda como un QR
 * listo, con «Registrar ingreso» (el mismo QR) como acción principal.
 */
export const HabilitadaParaHoy = {
  args: {
    ...base,
    canEnableToday: true,
    onEnableToday: fn(),
    scanPersonName: 'Coach Ficticio',
    scanPersonDoc: '28999111',
    scanTicketPaid: true,
    scanVerdict: { Icon: XCircle, tone: 'danger' },
    scanResult: { ...usedYesterday, enabledToday: true, canCheckIn: true },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Habilitada para hoy')).toBeInTheDocument()
    await expect(canvas.getByText('Vale hasta las 23:59 de hoy, con el mismo QR.')).toBeInTheDocument()
    await expect(canvas.queryByText('Credencial vencida')).toBeNull()
    await expect(canvas.queryByText(/derivá a la mesa/i)).toBeNull()
    await expect(canvasElement.querySelector('.admin-checkin-result--action')).not.toBeNull()
    await expect(canvas.getByRole('button', { name: /registrar ingreso/i })).toBeEnabled()
    await expect(canvas.queryByRole('button', { name: 'Habilitar para hoy' })).toBeNull()
  },
}

/**
 * Pase de 1 día con 2 QRs: el sábado entró sólo el de espectador. El domingo
 * el de ENTRENADOR —nunca escaneado— sale vencido, y la tarjeta explica por
 * qué: su par ya fijó el día.
 */
export const EntrenadorParYaEntro = {
  args: {
    ...base,
    scanPersonName: 'Coach Gómez',
    scanPersonDoc: '28999111',
    scanTicketPaid: true,
    scanVerdict: { Icon: XCircle, tone: 'danger' },
    scanResult: {
      kind: 'ticket',
      outcome: 'expired',
      canCheckIn: false,
      status: 'pagada',
      row: {
        id: 'tkt-5',
        type: 'espectador',
        name: 'Coach Gómez',
        document: '28999111',
        ticketTypeName: 'Entrenador 1 día',
        credentialLabel: 'ENTRENADOR',
        credentialScopes: ['athletes_coaches'],
        status: 'pagada',
        addons: [],
        validityMode: 'first_entry_day',
        validFrom: '2026-11-28T03:00:00.000Z',
        validUntil: '2026-11-29T03:00:00.000Z',
        bundle: {
          size: 2,
          lockedDay: '2026-11-28',
          firstEntry: { label: 'Espectador', gate: 'Tribuna', at: '2026-11-28T18:02:00.000Z' },
          credentials: [
            { label: 'Espectador', current: false, lastEntryAt: '2026-11-28T18:02:00.000Z', lastEntryGate: 'Tribuna' },
            { label: 'ENTRENADOR', current: true, lastEntryAt: null, lastEntryGate: null },
          ],
        },
      },
    },
  },
}

/** Primer ingreso del juego: avisa que fija el día de los dos QRs. */
export const EntrenadorPrimerIngreso = {
  args: {
    ...base,
    scanPersonName: 'Coach Gómez',
    scanPersonDoc: '28999111',
    scanTicketPaid: true,
    scanVerdict: { Icon: ScanLine, tone: 'action' },
    scanResult: {
      kind: 'ticket',
      outcome: 'ready',
      canCheckIn: true,
      status: 'pagada',
      row: {
        id: 'tkt-6',
        type: 'espectador',
        name: 'Coach Gómez',
        document: '28999111',
        ticketTypeName: 'Entrenador 1 día',
        credentialLabel: 'Espectador',
        credentialScopes: ['gate_tickets'],
        status: 'pagada',
        addons: [],
        validityMode: 'first_entry_day',
        bundle: {
          size: 2,
          lockedDay: null,
          firstEntry: null,
          credentials: [
            { label: 'Espectador', current: true, lastEntryAt: null, lastEntryGate: null },
            { label: 'ENTRENADOR', current: false, lastEntryAt: null, lastEntryGate: null },
          ],
        },
      },
    },
  },
}

/** Todavía no vigente: el QR es de un día posterior al de hoy. */
export const TodaviaNoVigente = {
  args: {
    ...base,
    scanPersonName: 'Juana Pérez',
    scanPersonDoc: '30111222',
    scanTicketPaid: true,
    scanVerdict: { Icon: Clock, tone: 'warning' },
    scanResult: {
      kind: 'ticket',
      outcome: 'not_yet_valid',
      canCheckIn: false,
      status: 'pagada',
      row: {
        id: 'tkt-4',
        type: 'espectador',
        name: 'Juana Pérez',
        document: '30111222',
        ticketTypeName: 'Público general — Día 2',
        credentialLabel: 'Entrada general',
        credentialScopes: ['gate_tickets'],
        status: 'pagada',
        addons: [],
        validFrom: '2026-08-16T03:00:00.000Z',
        validUntil: '2026-08-17T03:00:00.000Z',
      },
    },
  },
}

/** No encontrada: un QR que no es de este evento. */
export const NoEncontrada = {
  args: {
    ...base,
    scanPersonName: null,
    scanPersonDoc: null,
    scanVerdict: { Icon: XCircle, tone: 'danger' },
    scanResult: { kind: 'ticket', outcome: 'not_found', canCheckIn: false },
  },
}

/** Atleta inscripto, con su tanda y horario. */
export const Atleta = {
  args: {
    ...base,
    scanPersonName: 'Martín Ruiz',
    scanPersonDoc: '31222333',
    scanVerdict: { Icon: ScanLine, tone: 'action' },
    scanResult: {
      kind: 'registration',
      outcome: 'ready',
      canCheckIn: true,
      status: 'confirmada',
      row: {
        id: 'reg-1',
        type: 'atleta',
        name: 'Martín Ruiz',
        document: '31222333',
        status: 'confirmada',
        membershipStatus: 'activa',
        memberCode: 'PLU-ARG-2026-014',
        schedule: null,
      },
    },
  },
}

/**
 * Ficha completa del competidor (vía staff): foto, DNI y edad, torneo, día y
 * ronda importados del cronograma, si compite hoy y quién lo entrena.
 */
const PORTRAIT =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88"><rect width="88" height="88" fill="#3a3f4b"/><circle cx="44" cy="34" r="16" fill="#9aa1ad"/><rect x="18" y="56" width="52" height="30" rx="15" fill="#9aa1ad"/></svg>',
  )

export const AtletaFichaCompleta = {
  args: {
    ...base,
    scanPersonName: 'Martina Gómez',
    scanPersonDoc: '40111222',
    scanVerdict: { Icon: ScanLine, tone: 'action' },
    scanResult: {
      kind: 'registration',
      outcome: 'ready',
      canCheckIn: true,
      status: 'pagada',
      row: {
        id: 'reg-9',
        registrationId: 'reg-9',
        type: 'atleta',
        name: 'Martina Gómez',
        document: '40111222',
        status: 'pagada',
        birthDate: '1998-05-10',
        portraitUrl: PORTRAIT,
        eventTitle: 'Pitbull Classic 2026',
        coaches: { names: ['Ana Ruiz'], source: 'validated', selfCoached: false },
        membershipStatus: 'activa',
        memberCode: 'PLU-ARG-2026-112',
        meta: '-63 kg · Open',
        schedule: {
          dayId: 'day-1',
          dayIndex: 0,
          dayLabel: 'Día 1',
          dayDate: '2026-12-12',
          sessionId: 'ses-1a',
          sessionName: 'Ronda 1.A',
          platform: 'Plataforma 1',
          startsAt: '2026-12-12T12:00:00.000Z',
        },
      },
    },
  },
}

/* ── Competidor que también entrena (20271204100000) ─────────────────────── */

const competitorRow = {
  id: 'reg-2',
  registrationId: 'reg-2',
  type: 'atleta',
  name: 'Marco Entrenador',
  document: '30999201',
  status: 'pagada',
  membershipStatus: 'activa',
  memberCode: 'PLU-ARG-2026-031',
  meta: 'Raw · Open',
  schedule: { dayId: 'day-2', dayIndex: 1, dayLabel: 'Día 2', dayDate: '2026-12-13', sessionName: 'Tanda 3' },
}

/** En la entrada en calor: hoy no compite, pero entrena a Lola, que sí. Entra. */
export const CompetidorEntrenaHoy = {
  args: {
    ...base,
    scanPersonName: 'Marco Entrenador',
    scanPersonDoc: '30999201',
    scanVerdict: { Icon: ScanLine, tone: 'action' },
    scanResult: {
      kind: 'registration',
      outcome: 'ready',
      canCheckIn: true,
      status: 'pagada',
      row: {
        ...competitorRow,
        warmup: {
          allowed: true,
          reason: 'coach',
          competesDay: '2026-12-13',
          coaching: [
            { registrationId: 'r1', name: 'Lola Atleta', day: '2026-12-12', today: true },
            { registrationId: 'r2', name: 'Pedro Gómez', day: '2026-12-13', today: false },
          ],
          checkedInAt: null,
        },
      },
    },
  },
}

/** En la entrada en calor: hoy no compite ni entrena a nadie que compita. No abre. */
export const CompetidorNoLeToca = {
  args: {
    ...base,
    scanPersonName: 'Marco Entrenador',
    scanPersonDoc: '30999201',
    scanVerdict: { Icon: AlertTriangle, tone: 'warning' },
    scanResult: {
      kind: 'registration',
      outcome: 'wrong_zone',
      canCheckIn: false,
      status: 'pagada',
      row: {
        ...competitorRow,
        warmup: {
          allowed: false,
          reason: 'not_today',
          competesDay: '2026-12-13',
          coaching: [{ registrationId: 'r2', name: 'Pedro Gómez', day: '2026-12-13', today: false }],
          checkedInAt: null,
        },
      },
    },
  },
}

/**
 * Competidor que se presenta después del torneo: la credencial abre la puerta
 * sólo sus días (12 y 13 dic). La ficha dice por qué no abre y no ofrece
 * "Registrar ingreso"; el servidor lo rechaza igual (PLU15).
 */
export const AtletaFueraDeFecha = {
  args: {
    ...base,
    scanPersonName: 'Martina Gómez',
    scanPersonDoc: '40111222',
    scanVerdict: { Icon: XCircle, tone: 'danger' },
    scanResult: {
      kind: 'registration',
      outcome: 'expired',
      canCheckIn: false,
      status: 'pagada',
      row: {
        id: 'reg-out',
        registrationId: 'out',
        type: 'atleta',
        name: 'Martina Gómez',
        document: '40111222',
        status: 'pagada',
        eventTitle: 'Pitbull Classic 2026',
        doorWindow: {
          validFrom: '2026-12-12T03:00:00.000Z',
          validUntil: '2026-12-14T03:00:00.000Z',
          firstDay: '2026-12-12',
          lastDay: '2026-12-13',
        },
        coaches: { names: [], source: null, selfCoached: true },
        schedule: { dayId: 'd1', dayIndex: 0, dayLabel: 'Día 1', dayDate: '2026-12-12' },
      },
    },
  },
}

/**
 * La ficha tal como la ve Seguridad dos días antes del torneo: el QR del
 * competidor todavía no abre (vigencia 12–13 dic), compite el día 2 y no
 * declaró entrenador. Es el caso de la captura que motivó el pulido 10/12.
 */
export const AtletaAntesDelTorneo = {
  args: {
    ...base,
    scanPersonName: 'Tomás Herrera',
    scanPersonDoc: '41222333',
    scanVerdict: { Icon: Clock, tone: 'warning' },
    scanResult: {
      kind: 'registration',
      outcome: 'not_yet_valid',
      canCheckIn: false,
      status: 'pagada',
      row: {
        id: 'reg-early',
        registrationId: 'early',
        type: 'atleta',
        name: 'Tomás Herrera',
        document: '41222333',
        status: 'pagada',
        birthDate: '2002-03-20',
        eventTitle: 'Pitbull Classic',
        meta: 'Raw · Open',
        doorWindow: {
          validFrom: '2026-12-12T03:00:00.000Z',
          validUntil: '2026-12-14T03:00:00.000Z',
          firstDay: '2026-12-12',
          lastDay: '2026-12-13',
        },
        coaches: { names: [], source: null, selfCoached: false },
        schedule: {
          dayId: 'day-2',
          dayIndex: 1,
          dayLabel: 'Día 2',
          dayDate: '2026-12-13',
          sessionId: 'ses-2b',
          sessionName: 'Ronda 2.B',
          platform: 'Plataforma 1',
          startsAt: '2026-12-13T12:00:00.000Z',
        },
      },
    },
  },
}
