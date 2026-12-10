import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import {
  COPY_TTL_MS,
  clearOfflinePassCopy,
  offlineCopyOwner,
  readOfflinePassCopy,
  saveOfflinePassCopy,
} from '../src/lib/offlinePassCopy.js'
import { offlineTicketsFromWallets } from '../src/hooks/useAccountTickets.js'

/**
 * Sin señal la app no puede pedir la sesión: Mi QR y Mis entradas quedan
 * vacíos. La copia guarda lo mínimo para mostrar el QR en la puerta y se
 * borra al cerrar sesión o sola a las dos semanas.
 */

vi.mock('../src/lib/credentialQr.js', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, generateCredentialQr: vi.fn(async () => 'data:image/png;base64,qr') }
})

const athlete = {
  name: 'Martina Rivas',
  qrText: 'https://plu-arg.com/?credencial=d4444444-4444-4444-8444-444444444444',
  gateCode: 'KPR-7XM',
  memberCode: 'PLU-2026-001',
  eventTitle: 'Pitbull Classic 2026',
}

const ticket = {
  id: 't1',
  qrText: 'https://plu-arg.com/?credencial=qr-1&evento=pitbull-classic-2026&tipo=ticket',
  gateCode: 'K7M-2QD',
  ticketCode: 'TCK-00021',
  attendeeName: 'Camila Rearte',
  eventTitle: 'Pitbull Classic 2026',
  ticketTypeName: 'Público General 1 Día',
}

beforeEach(() => window.localStorage.clear())
afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe('copia del QR para usar sin señal', () => {
  it('guarda credencial y entradas por separado, de la misma cuenta', () => {
    saveOfflinePassCopy({ owner: 'ath-1', athlete })
    saveOfflinePassCopy({ owner: 'ath-1', tickets: [ticket] })

    const copy = readOfflinePassCopy()
    expect(copy.athlete).toMatchObject({ gateCode: 'KPR-7XM', name: 'Martina Rivas' })
    expect(copy.tickets).toEqual([expect.objectContaining({ id: 't1', gateCode: 'K7M-2QD' })])
  })

  it('nunca guarda el DNI ni otros datos que no van en la puerta', () => {
    saveOfflinePassCopy({
      owner: 'ath-1',
      tickets: [{ ...ticket, attendeeDni: '30111222', unitPrice: 20000, email: 'x@y.z' }],
    })
    const raw = window.localStorage.getItem('plu:offline-pass:v1')
    expect(raw).not.toContain('30111222')
    expect(raw).not.toContain('20000')
    expect(raw).not.toContain('x@y.z')
  })

  it('otra cuenta en el mismo teléfono reemplaza la copia entera', () => {
    saveOfflinePassCopy({ owner: 'ath-1', athlete })
    saveOfflinePassCopy({ owner: 'ath-2', tickets: [ticket] })

    const copy = readOfflinePassCopy()
    expect(copy.athlete).toBeNull()
    expect(copy.tickets).toHaveLength(1)
  })

  it('vence sola: a las dos semanas no se muestra', () => {
    const now = Date.parse('2026-12-08T12:00:00Z')
    saveOfflinePassCopy({ owner: 'ath-1', athlete, now })
    expect(readOfflinePassCopy(now + COPY_TTL_MS - 1000)).not.toBeNull()
    expect(readOfflinePassCopy(now + COPY_TTL_MS + 1000)).toBeNull()
  })

  it('sin QR (entradas usadas o selladas) borra esa parte', () => {
    saveOfflinePassCopy({ owner: 'ath-1', athlete, tickets: [ticket] })
    saveOfflinePassCopy({ owner: 'ath-1', tickets: [] })
    expect(readOfflinePassCopy().tickets).toEqual([])
    saveOfflinePassCopy({ owner: 'ath-1', athlete: null })
    expect(readOfflinePassCopy()).toBeNull()
  })

  it('cerrar sesión la borra', () => {
    saveOfflinePassCopy({ owner: 'ath-1', athlete })
    clearOfflinePassCopy()
    expect(readOfflinePassCopy()).toBeNull()
  })

  it('el dueño es la cuenta de atleta, o el email de quien sólo compró entradas', () => {
    expect(offlineCopyOwner({ athleteId: 'ATH-1', email: 'a@b.c' })).toBe('ath-1')
    expect(offlineCopyOwner({ email: 'Compra@Mail.com' })).toBe('compra@mail.com')
    expect(offlineCopyOwner(null)).toBeNull()
  })

  it('de la billetera guarda sólo las entradas con QR, con el mismo texto del QR', () => {
    const items = offlineTicketsFromWallets([
      {
        event: { title: 'Pitbull Classic 2026' },
        tickets: [
          { id: 't1', qrToken: 'qr-1', eventSlug: 'pitbull-classic-2026', gateCode: 'K7M-2QD', attendeeName: 'Camila' },
          { id: 't2', qrToken: null, eventSlug: 'pitbull-classic-2026', attendeeName: 'Sellada' },
        ],
      },
    ])
    expect(items).toHaveLength(1)
    expect(items[0].qrText).toContain('credencial=qr-1')
    expect(items[0].qrText).toContain('evento=pitbull-classic-2026')
    expect(items[0].qrText).toContain('tipo=ticket')
    expect(items[0].eventTitle).toBe('Pitbull Classic 2026')
  })
})

describe('copia sin señal de un pase de 1 día (12 o 13/12)', () => {
  // Sábado 12/12 14:00 y domingo 13/12 14:00, hora argentina.
  const SATURDAY = Date.parse('2026-12-12T17:00:00.000Z')
  const SUNDAY = Date.parse('2026-12-13T17:00:00.000Z')
  const oneDay = {
    ...ticket,
    validityMode: 'first_entry_day',
    validFrom: '2026-12-12T00:00:00-03:00',
    validUntil: '2026-12-14T00:00:00-03:00',
  }

  it('guardada después de entrar el sábado: el domingo no muestra el QR', () => {
    saveOfflinePassCopy({
      owner: 'ath-1',
      now: SATURDAY,
      tickets: [{ ...oneDay, accessActivatedAt: '2026-12-12T10:05:00-03:00', entered: true }],
    })
    // El sábado ya entró con este QR: tampoco se vuelve a mostrar.
    expect(readOfflinePassCopy(SATURDAY)).toBeNull()
    expect(readOfflinePassCopy(SUNDAY)).toBeNull()
  })

  it('la otra credencial del juego sigue el sábado y el domingo ya no', () => {
    saveOfflinePassCopy({
      owner: 'ath-1',
      now: SATURDAY,
      tickets: [{ ...oneDay, accessActivatedAt: '2026-12-12T10:05:00-03:00', entered: false }],
    })
    expect(readOfflinePassCopy(SATURDAY).tickets).toHaveLength(1)
    expect(readOfflinePassCopy(SUNDAY)).toBeNull()
  })

  it('sin día fijado vale cualquiera de los dos, y nada después del 13', () => {
    saveOfflinePassCopy({ owner: 'ath-1', now: SATURDAY, tickets: [oneDay] })
    expect(readOfflinePassCopy(SUNDAY).tickets).toHaveLength(1)
    expect(readOfflinePassCopy(Date.parse('2026-12-14T04:00:00.000Z'))).toBeNull()
  })

  it('de la billetera guarda la vigencia y si esta credencial entró', () => {
    const [item] = offlineTicketsFromWallets([
      {
        event: { title: 'Pitbull Classic 2026' },
        tickets: [
          {
            id: 't1',
            qrToken: 'qr-1',
            eventSlug: 'pitbull-classic-2026',
            validityMode: 'first_entry_day',
            accessActivatedAt: '2026-12-12T10:05:00-03:00',
            validFrom: '2026-12-12T00:00:00-03:00',
            validUntil: '2026-12-13T00:00:00-03:00',
            checkedInAt: null,
          },
        ],
      },
    ])
    expect(item).toMatchObject({
      validityMode: 'first_entry_day',
      accessActivatedAt: '2026-12-12T10:05:00-03:00',
      entered: false,
    })
  })
})

describe('botón "Ver mi QR guardado"', () => {
  async function renderLauncher(props) {
    const { default: OfflinePassLauncher } = await import('../src/components/ui/OfflinePassLauncher.jsx')
    return render(
      <I18nProvider>
        <OfflinePassLauncher {...props} />
      </I18nProvider>,
    )
  }

  it('sin sesión y con copia, abre los QR con el código para dictar', async () => {
    saveOfflinePassCopy({ owner: 'ath-1', athlete, tickets: [ticket] })
    await renderLauncher({ session: null })

    fireEvent.click(screen.getByRole('button', { name: 'Ver mi QR guardado' }))

    const dialog = screen.getByRole('dialog', { name: 'Tu QR guardado en este teléfono' })
    expect(dialog.textContent).toContain('KPR-7XM')
    expect(dialog.textContent).toContain('K7M-2QD')
    expect(dialog.textContent).toContain('Camila Rearte')
    expect(dialog.textContent).toContain('cantale este código a seguridad')
  })

  it('un pase de 1 día sin día fijado avisa que vale un solo día', async () => {
    saveOfflinePassCopy({
      owner: 'ath-1',
      tickets: [{ ...ticket, validityMode: 'first_entry_day', validUntil: '2099-01-01T00:00:00Z' }],
    })
    await renderLauncher({ session: null })
    fireEvent.click(screen.getByRole('button', { name: 'Ver mi QR guardado' }))
    expect(screen.getByRole('dialog').textContent).toContain('Pase de 1 día: vale el primer día que entres')
  })

  it('con la sesión cargada no aparece: Mi QR ya lo muestra', async () => {
    saveOfflinePassCopy({ owner: 'ath-1', athlete })
    await renderLauncher({ session: { role: 'athlete_plu', athleteId: 'ath-1' } })
    expect(screen.queryByRole('button', { name: /QR guardado/ })).toBeNull()
  })

  it('mientras la sesión se restaura tampoco aparece', async () => {
    saveOfflinePassCopy({ owner: 'ath-1', athlete })
    await renderLauncher({ session: null, sessionPending: true })
    expect(screen.queryByRole('button', { name: /QR guardado/ })).toBeNull()
  })

  it('sin copia no aparece, y desaparece al borrarla', async () => {
    saveOfflinePassCopy({ owner: 'ath-1', athlete })
    await renderLauncher({ session: null })
    expect(screen.getByRole('button', { name: 'Ver mi QR guardado' })).toBeTruthy()
    act(() => clearOfflinePassCopy())
    expect(screen.queryByRole('button', { name: /QR guardado/ })).toBeNull()
  })

  it('sin señal lo dice en el botón', async () => {
    saveOfflinePassCopy({ owner: 'ath-1', athlete })
    const onLine = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    try {
      await renderLauncher({ session: null })
      expect(screen.getByRole('button', { name: 'Sin señal · Ver mi QR guardado' })).toBeTruthy()
    } finally {
      onLine.mockRestore()
    }
  })
})

describe('relectura automática de la billetera', () => {
  it('la medianoche de Argentina es a las 03:00 UTC', async () => {
    const { nextArgentinaMidnight, nextWalletRefreshAt } = await import('../src/hooks/useAccountTickets.js')
    // Sábado 12/12 23:59 en Argentina → domingo 00:00.
    expect(nextArgentinaMidnight(Date.parse('2026-12-13T02:59:00Z'))).toBe(Date.parse('2026-12-13T03:00:00Z'))
    expect(nextArgentinaMidnight(Date.parse('2026-12-13T03:00:00Z'))).toBe(Date.parse('2026-12-14T03:00:00Z'))
    // Un QR sellado que se revela antes de la medianoche manda la relectura.
    const now = Date.parse('2026-12-11T12:00:00Z')
    const at = nextWalletRefreshAt([{ tickets: [{ revealAt: '2026-12-11T15:00:00Z' }] }], now)
    expect(at).toBe(Date.parse('2026-12-11T15:00:03Z'))
    expect(nextWalletRefreshAt([], now)).toBe(Date.parse('2026-12-12T03:00:05Z'))
  })
})
