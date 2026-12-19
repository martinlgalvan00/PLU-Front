import { CheckCircle2, CircleAlert, Clock, History, ScanLine } from 'lucide-react'
import { expect, within } from 'storybook/test'
import '../../styles/pages/admin.css'
import '../../styles/pages/checkin-app.css'
import SecurityStationResult from './SecurityStationResult.jsx'

/**
 * Resultado del puesto de Seguridad. Personas ficticias: el retrato es un
 * dibujo neutro, nunca una foto real.
 */
const PORTRAIT =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88"><rect width="88" height="88" fill="#3a3f4b"/><circle cx="44" cy="34" r="16" fill="#9aa1ad"/><rect x="18" y="56" width="52" height="30" rx="15" fill="#9aa1ad"/></svg>',
  )

/** Hoy en Argentina: la story del que compite hoy no envejece. */
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(
  new Date(),
)

export default {
  title: 'Admin/Seguridad/Resultado del puesto',
  component: SecurityStationResult,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <div className="checkin-app checkin-app--station">
        <main className="checkin-app__station">
          <Story />
        </main>
      </div>
    ),
  ],
  args: { status: 'ready', label: 'Listo para escanear', Icon: ScanLine, scanId: 0 },
}

export const Listo = {}

/** Competidor que hoy compite: pasa y entra a la entrada en calor. */
export const CompetidorCompiteHoy = {
  args: {
    status: 'checked_in',
    label: 'Ingreso registrado correctamente',
    Icon: CheckCircle2,
    scanId: 1,
    person: {
      kind: 'athlete',
      name: 'Martina Rivas',
      detail: 'Raw · Open',
      credential: null,
      warmup: { allowed: true, reason: 'competes' },
      schedule: {
        day: 'Día 1',
        date: TODAY,
        session: 'Ronda 4.A',
        platform: 'Plataforma 1',
        startsAt: `${TODAY}T14:00:00-03:00`,
        weighInAt: null,
      },
      portraitUrl: PORTRAIT,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('status')).toHaveTextContent('Ingreso registrado')
    await expect(canvas.getByText('Martina Rivas')).toBeInTheDocument()
    await expect(canvas.getByText(/Sí · compite hoy/)).toBeInTheDocument()
    await expect(canvas.getByText(/Ronda 4.A/)).toBeInTheDocument()
    await expect(canvas.getByText('Inicio 14:00 · Plataforma 1')).toBeInTheDocument()
    await expect(canvas.getByRole('img', { name: /Martina Rivas/ })).toBeInTheDocument()
  },
}

/** Ya entró: dice cuándo y por qué puerta, para la discusión en la fila. */
// Hoy a las 10:20 en Argentina: un ingreso de OTRO día ya no dice «a las
// 10:20» sino «el sáb 15 ago 10:20» (12/12, pase de 1 día).
const TODAY_AR = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
const ENTERED_TODAY_AT = `${TODAY_AR}T13:20:00.000Z`

export const CompetidorYaIngreso = {
  args: {
    status: 'already_used',
    label: 'Ya ingresó',
    Icon: CircleAlert,
    scanId: 2,
    person: {
      kind: 'athlete',
      name: 'Nicolás Aguirre',
      detail: 'Raw With Wraps · Junior',
      credential: null,
      warmup: { allowed: false, reason: 'not_today' },
      schedule: {
        day: 'Día 2',
        date: '2026-08-16',
        session: 'Ronda 6.B',
        platform: 'Plataforma 2',
        startsAt: '2026-08-16T08:00:00-03:00',
        weighInAt: null,
      },
      portraitUrl: null,
    },
    previous: { at: ENTERED_TODAY_AT, gate: 'Puerta principal' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText(/No · hoy no compite ni entrena/)).toBeInTheDocument()
    await expect(canvas.getByText('Otro día')).toBeInTheDocument()
    await expect(canvas.getByText('Ingresó a las 10:20 por Puerta principal')).toBeInTheDocument()
  },
}

/**
 * La respuesta del primer intento se perdió y el reintento reconoce el ingreso
 * que este teléfono había registrado: ámbar con "hace X s", no el verde de un
 * ingreso nuevo. Pasa si es la misma persona (auditoría 10/12).
 */
export const IngresoReconocidoEnElReintento = {
  args: {
    status: 'replayed_admission',
    label: 'Ingreso registrado hace 12 s',
    Icon: History,
    scanId: 3,
    next: 'Es el ingreso que quedó en duda en este teléfono. Si es la misma persona, pasa; si es otra, no pasa: derivá a la mesa.',
    person: { kind: 'ticket', name: 'Lucía Benítez', credential: 'PÚBLICO GENERAL 1 DÍA', detail: null, portraitUrl: null },
    // Relativo a ahora, como el ingreso real de "hace 12 s": con una fecha
    // fija, desde el día siguiente la tarjeta suma el día y el texto cambia.
    previous: { at: new Date(Date.now() - 12_000).toISOString(), gate: 'Puerta principal' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const result = canvasElement.querySelector('.station-result')
    await expect(result).toHaveAttribute('data-outcome', 'replayed_admission')
    await expect(canvas.getByRole('status')).toHaveTextContent('Ingreso registrado hace 12 s')
    const card = within(result)
    await expect(card.getByText(/Si es la misma persona, pasa/)).toBeInTheDocument()
    await expect(card.getByText(/Ingresó a las .* por Puerta principal/)).toBeInTheDocument()
    // Ámbar (aviso), nunca el verde de un ingreso nuevo.
    const style = getComputedStyle(result)
    const tone = style.getPropertyValue('--station-tone').trim()
    await expect(tone).toBe(style.getPropertyValue('--admin-status-warning').trim())
    await expect(tone).not.toBe(style.getPropertyValue('--admin-status-success').trim())
  },
}

/** Compite otro día y hoy entra a la entrada en calor por los atletas que entrena. */
export const CompetidorQueEntrena = {
  args: {
    status: 'checked_in',
    label: 'Ingreso registrado',
    Icon: CheckCircle2,
    scanId: 1,
    person: {
      kind: 'athlete',
      name: 'Diego Ferrari',
      detail: 'Raw · Open',
      credential: null,
      warmup: { allowed: true, reason: 'coach' },
      schedule: { day: 'Día 2', date: '2099-12-13', session: 'Ronda 7.B', platform: 'Plataforma 1' },
      coaching: [
        {
          name: 'Tomás Ibarra',
          today: true,
          schedule: {
            day: 'Día 1',
            date: TODAY,
            session: 'Ronda 2.A',
            platform: 'Plataforma 2',
            startsAt: `${TODAY}T10:30:00-03:00`,
          },
        },
        {
          name: 'Paula Medina',
          today: false,
          schedule: { day: 'Día 2', date: '2099-12-13', session: 'Ronda 5.B' },
        },
      ],
      portraitUrl: PORTRAIT,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Competidor · Entrenador/a')).toBeInTheDocument()
    await expect(canvas.getByText('Entrena a')).toBeInTheDocument()
    await expect(canvas.getByText('Tomás Ibarra')).toBeInTheDocument()
    await expect(canvas.getByText(/Día 1 · Ronda 2.A · 10:30 · Plataforma 2/)).toBeInTheDocument()
    await expect(canvas.getByText('Compite hoy')).toBeInTheDocument()
  },
}

/** Entrenador con credencial de calentamiento. */
export const Entrenador = {
  args: {
    status: 'checked_in',
    label: 'Ingreso registrado correctamente',
    Icon: CheckCircle2,
    scanId: 3,
    person: {
      kind: 'ticket',
      name: 'Coach Gómez',
      credential: 'ENTRENADOR',
      detail: 'Entrenadores',
      warmup: { allowed: true, reason: 'credential' },
      portraitUrl: null,
    },
  },
}

/** Espectador en el puesto de la entrada en calor: no abre esta zona. */
export const EspectadorZonaIncorrecta = {
  args: {
    status: 'wrong_zone',
    label: 'Esta credencial no abre esta zona',
    Icon: CircleAlert,
    scanId: 4,
    person: {
      kind: 'ticket',
      name: 'Juana Pérez',
      credential: 'Entrada general',
      detail: 'Público general',
      warmup: { allowed: false, reason: 'not_included' },
      portraitUrl: null,
    },
  },
}

/** Sin datos (credencial inexistente u otro evento): sólo el veredicto. */
export const NoEncontrada = {
  args: {
    status: 'not_found',
    label: 'Entrada no encontrada',
    next: 'Con ese QR no pasa. Buscalo por DNI o nombre; si no aparece, derivá a la mesa.',
    Icon: CircleAlert,
    scanId: 5,
  },
}

/**
 * Sin señal (modo C): pasa, pero no es un ingreso confirmado. Borde punteado,
 * reloj en vez de tilde y la nota de contra qué lista se validó.
 */
export const GuardadoSinSenal = {
  args: {
    status: 'queued_offline',
    label: 'Pasa · guardado sin señal',
    Icon: Clock,
    scanId: 6,
    note: 'Validado con la lista de las 10:05. Se confirma cuando vuelva internet.',
    person: {
      kind: 'ticket',
      name: 'Lucía Ferraro',
      credential: 'GENERAL',
      detail: 'Entrada general',
      warmup: null,
      portraitUrl: null,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('status')).toHaveTextContent('Pasa · guardado sin señal')
    await expect(canvas.getByText(/Se confirma cuando vuelva internet/)).toBeInTheDocument()
  },
}

/** Sin señal y fuera de la lista del teléfono: no pasa, pero no se lo trata de fraude. */
export const FueraDeLaListaSinSenal = {
  args: {
    status: 'offline_not_found',
    label: 'No está en la lista del teléfono. No pasa: derivá a la mesa.',
    Icon: CircleAlert,
    scanId: 7,
  },
}

/** 12/12: el ENTRENADOR mostró su QR en la puerta general; entra con su Espectador. */
export const EntrenadorEntraConEspectador = {
  args: {
    status: 'identified',
    label: 'Cotejá y confirmá',
    Icon: ScanLine,
    scanId: 1,
    admitVia: { credentialLabel: 'Espectador', scannedLabel: 'ENTRENADOR' },
    person: {
      kind: 'ticket',
      name: 'Lucas Fernández',
      detail: 'Entrenador · 2 días',
      credential: 'Espectador',
    },
  },
}
