import { describe, expect, it } from 'vitest'
import es from '../src/i18n/locales/es.js'
import { translate } from '../src/i18n/translate.js'
import { describeTicketValidity, ticketValidityLines } from '../src/lib/ticketValidityCopy.js'
import { HOLDER_CREDENTIAL_STATE, holderCredentialState } from '../src/lib/ticketHolderState.js'

const t = (key, vars) => translate(es, key, vars)
const days = [
  { id: 'd1', label: 'Día 1', date: '2026-12-12', dayIndex: 0 },
  { id: 'd2', label: 'Día 2', date: '2026-12-13', dayIndex: 1 },
]
// Reloj fijo: domingo 13/12 11:00 en Argentina. Nunca la fecha real.
const SUNDAY = new Date('2026-12-13T14:00:00.000Z')
const SATURDAY = new Date('2026-12-12T15:00:00.000Z')

function lines(ticket, options = {}) {
  const { now = SUNDAY, bundle, withBundleSummary } = options
  return ticketValidityLines(describeTicketValidity(ticket, { now, bundle }), {
    t,
    locale: 'es',
    withBundleSummary,
  }).map((line) => line.text)
}

describe('la entrada dice qué vale', () => {
  it('pase de 1 día sin usar: un solo día, a elección', () => {
    expect(lines({ validityMode: 'first_entry_day', accessDays: days }, { now: SATURDAY })).toEqual([
      'Válida un solo día: sáb, 12 dic o dom, 13 dic',
      'El primer ingreso lo deja válido sólo hasta el final de ese día.',
    ])
  })

  it('pase de 1 día usado el sábado: dice cuándo y que no vale el domingo', () => {
    const used = {
      validityMode: 'first_entry_day',
      accessDays: days,
      accessActivatedAt: '2026-12-12T13:44:00.000Z',
      checkedInAt: '2026-12-12T13:44:00.000Z',
    }
    expect(lines(used)).toEqual(['Usada el sáb, 12 dic a las 10:44. No vale el dom, 13 dic.'])
    // El mismo sábado se dice "hoy".
    expect(lines(used, { now: SATURDAY })).toEqual(['Usada hoy a las 10:44. No vale el dom, 13 dic.'])
  })

  it('pase de 2 días: vale los dos y avisa si ya entró hoy', () => {
    const pass = { validityMode: 'event_days', accessDays: days }
    expect(lines(pass, { now: SATURDAY })).toEqual(['Válida los dos días: sáb, 12 dic y dom, 13 dic'])
    expect(lines({ ...pass, lastCheckedInAt: '2026-12-12T12:05:00.000Z' }, { now: SATURDAY })).toEqual([
      'Válida los dos días: sáb, 12 dic y dom, 13 dic',
      'Ya ingresó hoy a las 09:05. Vuelve a valer el dom, 13 dic.',
    ])
    // El ingreso del sábado no es "hoy" el domingo.
    expect(lines({ ...pass, lastCheckedInAt: '2026-12-12T12:05:00.000Z' })).toEqual([
      'Válida los dos días: sáb, 12 dic y dom, 13 dic',
    ])
  })

  it('cada QR de un pase de entrenador dice que es el mismo día y para qué es', () => {
    const door = {
      id: 'a',
      validityMode: 'first_entry_day',
      accessDays: days,
      credentialScopes: ['gate_tickets', 'athletes_coaches'],
    }
    const warmup = { ...door, id: 'b' }
    expect(lines(door, { bundle: [door, warmup], now: SATURDAY })).toEqual([
      'Válida un solo día: sáb, 12 dic o dom, 13 dic',
      'El primer ingreso lo deja válido sólo hasta el final de ese día.',
      'Mismo pase, mismo día: mostrá uno en la puerta y el otro en la entrada en calor.',
    ])
    // Con el resumen del juego en pantalla, sólo lo que el resumen no dice.
    expect(lines(door, { bundle: [door, warmup], now: SATURDAY, withBundleSummary: true })).toEqual([
      'Mismo pase, mismo día: mostrá uno en la puerta y el otro en la entrada en calor.',
    ])
    const twoDays = { ...door, validityMode: 'event_days' }
    expect(lines(twoDays, { bundle: [twoDays, { ...twoDays, id: 'b' }] }).at(-1)).toBe(
      'Mismo pase: mostrá uno en la puerta y el otro en la entrada en calor.',
    )
  })

  it('una entrada de dos QR sin entrada en calor no habla de pares', () => {
    const a = { id: 'a', validityMode: 'event_days', accessDays: days, credentialScopes: ['gate_tickets'] }
    expect(lines(a, { bundle: [a, { ...a, id: 'b' }] })).toEqual([
      'Válida los dos días: sáb, 12 dic y dom, 13 dic',
    ])
  })

  it('habilitada por excepción: muestra la ventana y vuelve a mostrar el QR', () => {
    const reopened = {
      validityMode: 'first_entry_day',
      accessDays: days,
      accessActivatedAt: '2026-12-12T13:44:00.000Z',
      checkedInAt: '2026-12-12T13:44:00.000Z',
      accessOverrideValidFrom: '2026-12-13T12:00:00.000Z',
      accessOverrideValidUntil: '2026-12-14T02:59:00.000Z',
    }
    expect(lines(reopened)).toEqual(['Habilitada por excepción hasta el dom, 13 dic a las 23:59'])
    expect(holderCredentialState(reopened, SUNDAY)).toBe(HOLDER_CREDENTIAL_STATE.LIVE)

    const enteredAgain = { ...reopened, lastCheckedInAt: '2026-12-13T13:10:00.000Z' }
    expect(lines(enteredAgain)).toEqual([
      'Habilitada por excepción hasta el dom, 13 dic a las 23:59',
      'Ya ingresó hoy a las 10:10',
    ])
    expect(holderCredentialState(enteredAgain, SUNDAY)).toBe(HOLDER_CREDENTIAL_STATE.USED)

    // Vencida la excepción, rige la regla del pase.
    const monday = new Date('2026-12-14T15:00:00.000Z')
    expect(holderCredentialState(reopened, monday)).toBe(HOLDER_CREDENTIAL_STATE.EXPIRED)
    expect(lines(reopened, { now: monday })[0]).toMatch(/^Usada el sáb, 12 dic/)
  })

  it('lee también la fila cruda del servidor (mail)', () => {
    const row = {
      qr_validity_mode: 'first_entry_day',
      ticket_types: {
        ticket_type_days: [
          { event_days: { id: 'd1', label: 'Día 1', date: '2026-12-12', day_index: 0 } },
          { event_days: { id: 'd2', label: 'Día 2', date: '2026-12-13', day_index: 1 } },
        ],
      },
    }
    expect(lines(row, { now: SATURDAY })[0]).toBe('Válida un solo día: sáb, 12 dic o dom, 13 dic')
  })

  it('sin datos de vigencia no inventa nada', () => {
    expect(lines({})).toEqual([])
    expect(ticketValidityLines(null, { t })).toEqual([])
  })
})
