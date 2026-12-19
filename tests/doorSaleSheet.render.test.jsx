import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import DoorSaleSheet from '../src/components/admin/DoorSaleSheet.jsx'

const release = vi.fn()
vi.mock('../src/lib/doorActivity.js', async (importOriginal) => ({
  ...(await importOriginal()),
  acquireDoorBusy: vi.fn(() => release),
}))

// El QR se genera en el navegador con canvas: en jsdom no hay, y no es lo que
// se prueba acá (lo cubre credentialQr).
vi.mock('../src/lib/credentialQr.js', async (importOriginal) => ({
  ...(await importOriginal()),
  generateCredentialQr: vi.fn().mockResolvedValue('data:image/png;base64,AAAA'),
}))

const { acquireDoorBusy } = await import('../src/lib/doorActivity.js')

const PUBLIC_2D = {
  id: 'type-pg-2d',
  name: 'PÚBLICO GENERAL 2 DÍAS (Incluye el ingreso los dos días del evento)',
  price: 24000,
  manualPrice: 20000,
  active: true,
}
const COACH_1D = {
  id: 'type-coach-1d',
  name: 'ENTRENADOR 1 DÍA',
  price: 27000,
  manualPrice: 25000,
  active: true,
}
const PUBLIC_1D = {
  id: 'type-pg-1d',
  name: 'PÚBLICO GENERAL 1 DÍA',
  price: 17000,
  manualPrice: 15000,
  active: true,
}
const INACTIVE = { id: 'type-off', name: 'VIEJA', price: 1000, active: false }

// «¿Quién entra?» (12/12): las entradas de entrenador se ven al elegir Entrenador.
function pickCoach() {
  fireEvent.click(screen.getByRole('radio', { name: /^Entrenador/ }))
}

const SOLD = {
  approved: true,
  order: { id: 'order-1', amount: 20000, currency: 'ARS' },
  tickets: [
    {
      id: 'ticket-1',
      attendeeName: 'Juana Pérez',
      ticketTypeId: 'type-pg-2d',
      ticketCode: 'PLU-ABC',
      gateCode: 'K7Q-2MX',
      qrToken: 'qr-token-1',
    },
  ],
}

beforeAll(() => {
  if (typeof window.requestAnimationFrame !== 'function') {
    window.requestAnimationFrame = (cb) => setTimeout(cb, 0)
    window.cancelAnimationFrame = (id) => clearTimeout(id)
  }
  if (typeof URL.createObjectURL !== 'function') {
    URL.createObjectURL = () => 'blob:proof'
    URL.revokeObjectURL = () => {}
  }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function renderSheet(props = {}) {
  const handlers = {
    onSell: vi.fn().mockResolvedValue(SOLD),
    onDiscard: vi.fn().mockResolvedValue({ ok: true }),
    onClose: vi.fn(),
    getDraft: vi.fn(() => null),
    onPrepareProof: vi.fn(async (file) => file),
    findPerson: vi.fn().mockResolvedValue(null),
  }
  const utils = render(
    <I18nProvider>
      <DoorSaleSheet
        eventSlug="pitbull-classic-2026"
        eventTitle="Pitbull Classic"
        ticketTypes={[PUBLIC_2D, COACH_1D, INACTIVE]}
        {...handlers}
        {...props}
      />
    </I18nProvider>,
  )
  return { ...utils, ...handlers, ...props }
}

function fillPerson({ name = 'Juana Pérez', dni = '30111222', email = 'juana@example.com' } = {}) {
  fireEvent.change(screen.getByLabelText('Nombre y apellido'), { target: { value: name } })
  fireEvent.change(screen.getByLabelText('DNI'), { target: { value: dni } })
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } })
}

function attachProof(container) {
  const file = new File(['img'], 'comprobante.jpg', { type: 'image/jpeg' })
  const input = container.querySelector('input[type="file"][capture]')
  fireEvent.change(input, { target: { files: [file] } })
  return file
}

const submitButton = () => screen.getByRole('button', { name: /Habilitar entrada/ })

describe('DoorSaleSheet', () => {
  it('con un solo tipo activo queda preelegido', () => {
    renderSheet({ ticketTypes: [PUBLIC_2D, INACTIVE] })
    expect(screen.getByRole('radio', { name: /PÚBLICO GENERAL 2 DÍAS/ }).checked).toBe(true)
    expect(screen.queryByRole('radio', { name: /VIEJA/ })).toBeNull()
  })

  it('con varios tipos no preelige ninguno y pide elegir', async () => {
    const { onSell } = renderSheet({ ticketTypes: [PUBLIC_2D, PUBLIC_1D, COACH_1D] })
    fillPerson()
    fireEvent.click(screen.getByRole('radio', { name: /Efectivo/ }))
    fireEvent.click(submitButton())
    expect(await screen.findByText('Elegí la entrada.')).toBeTruthy()
    expect(onSell).not.toHaveBeenCalled()
  })

  it('los tipos se leen sin gritar: "Público general" y "2 días" aparte (12/12)', () => {
    renderSheet()
    expect(screen.getByText('Público general')).toBeTruthy()
    expect(screen.getByText('2 días')).toBeTruthy()
    // El nombre completo sigue siendo el nombre accesible de la opción.
    expect(screen.getByRole('radio', { name: /PÚBLICO GENERAL 2 DÍAS/ })).toBeTruthy()
    pickCoach()
    expect(screen.getByText('1 día')).toBeTruthy()
    expect(screen.queryByText('ENTRENADOR 1 DÍA')).toBeNull()
  })

  it('si las entradas visibles se llaman igual, el título es los días (12/12)', () => {
    renderSheet({ ticketTypes: [PUBLIC_2D, PUBLIC_1D] })
    expect(screen.getByText('2 días')).toBeTruthy()
    expect(screen.getByText('1 día')).toBeTruthy()
    expect(screen.queryByText('Público general')).toBeNull()
    expect(screen.getByRole('radio', { name: /PÚBLICO GENERAL 1 DÍA/ })).toBeTruthy()
  })

  it('antes de habilitar, el pie confirma nombre, DNI con puntos y el mail (12/12)', () => {
    const { baseElement } = renderSheet({ ticketTypes: [PUBLIC_2D] })
    fillPerson()
    const confirm = baseElement.querySelector('.door-sale__confirm')
    expect(confirm.textContent).toContain('Juana Pérez')
    expect(confirm.textContent).toContain('DNI 30.111.222')
    expect(confirm.textContent).toContain('Se envía a juana@example.com')
  })

  it('sin entrada elegida, el total dice qué falta en vez de una raya (12/12)', () => {
    renderSheet({ ticketTypes: [PUBLIC_2D, PUBLIC_1D] })
    expect(screen.getByText('Elegí la entrada')).toBeTruthy()
    expect(screen.queryByText('—')).toBeNull()
  })

  it('muestra el precio de puerta (manual), no el de lista', () => {
    renderSheet({ ticketTypes: [PUBLIC_2D] })
    expect(screen.getAllByText(/20\.000/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/24\.000/)).toBeNull()
  })

  it('transferencia sin foto (12/12): vende igual, sin archivo', async () => {
    const { onSell } = renderSheet({ ticketTypes: [PUBLIC_2D] })
    fillPerson()
    expect(screen.getByRole('group', { name: 'Foto de la transferencia (opcional)' })).toBeTruthy()
    fireEvent.click(submitButton())
    await waitFor(() => expect(onSell).toHaveBeenCalledTimes(1))
    expect(onSell.mock.calls[0][1]).toBeNull()
    expect(screen.queryByText('Falta la foto del comprobante.')).toBeNull()
  })

  it('efectivo oculta el comprobante', () => {
    const { baseElement: container } = renderSheet({ ticketTypes: [PUBLIC_2D] })
    expect(container.querySelector('input[type="file"]')).not.toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: /Efectivo/ }))
    expect(container.querySelector('input[type="file"]')).toBeNull()
  })

  it('DNI inválido muestra el error junto al campo', async () => {
    const { onSell } = renderSheet({ ticketTypes: [PUBLIC_2D] })
    fillPerson({ dni: '12' })
    fireEvent.click(screen.getByRole('radio', { name: /Efectivo/ }))
    fireEvent.click(submitButton())
    const dni = screen.getByLabelText('DNI')
    await waitFor(() => expect(dni.getAttribute('aria-invalid')).toBe('true'))
    expect(onSell).not.toHaveBeenCalled()
  })

  it('transferencia con foto arma el payload y manda el archivo', async () => {
    const { onSell, baseElement: container } = renderSheet({ ticketTypes: [PUBLIC_2D] })
    fillPerson({ email: '  Juana@Example.com ' })
    const file = attachProof(container)
    fireEvent.click(submitButton())
    await waitFor(() => expect(onSell).toHaveBeenCalledTimes(1))
    const [payload, sentFile, options] = onSell.mock.calls[0]
    expect(payload).toEqual({
      eventSlug: 'pitbull-classic-2026',
      attendees: [{ fullName: 'Juana Pérez', dni: '30111222', ticketTypeId: 'type-pg-2d' }],
      buyer: { name: 'Juana Pérez', email: 'juana@example.com' },
      manualPaymentChannel: 'bank_transfer',
    })
    expect(sentFile).toBe(file)
    expect(typeof options.onStage).toBe('function')
  })

  it('venta lista muestra el código de puerta y el mail', async () => {
    renderSheet({ ticketTypes: [PUBLIC_2D] })
    fillPerson()
    fireEvent.click(screen.getByRole('radio', { name: /Efectivo/ }))
    fireEvent.click(submitButton())
    expect(await screen.findByText('K7Q-2MX')).toBeTruthy()
    expect(screen.getByText(/juana@example\.com/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Otra entrada' })).toBeTruthy()
  })

  it('Otra entrada conserva tipo y medio y limpia la persona', async () => {
    renderSheet()
    pickCoach()
    fireEvent.click(screen.getByRole('radio', { name: /ENTRENADOR 1 DÍA/ }))
    fireEvent.click(screen.getByRole('radio', { name: /Efectivo/ }))
    fillPerson()
    fireEvent.click(submitButton())
    fireEvent.click(await screen.findByRole('button', { name: 'Otra entrada' }))
    expect(screen.getByRole('radio', { name: /ENTRENADOR 1 DÍA/ }).checked).toBe(true)
    expect(screen.getByRole('radio', { name: /Efectivo/ }).checked).toBe(true)
    expect(screen.getByLabelText('Nombre y apellido').value).toBe('')
    expect(screen.getByLabelText('DNI').value).toBe('')
    expect(screen.getByLabelText('Email').value).toBe('')
  })

  it('error del servidor aparece en role=alert y el botón vuelve a estar habilitado', async () => {
    const onSell = vi.fn().mockResolvedValue({
      error: 'El pago con Transferencia no está habilitado para este evento.',
      stage: 'create',
      canDiscard: false,
    })
    const { baseElement: container } = renderSheet({ ticketTypes: [PUBLIC_2D], onSell })
    fillPerson()
    attachProof(container)
    fireEvent.click(submitButton())
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('no está habilitado para este evento')
    expect(submitButton().disabled).toBe(false)
    expect(within(alert).queryByRole('button', { name: 'Descartar venta' })).toBeNull()
  })

  it('con una orden creada sin aprobar ofrece descartarla', async () => {
    const onSell = vi.fn().mockResolvedValue({
      error: 'No se pudo subir el comprobante.',
      stage: 'upload',
      canDiscard: true,
    })
    const { baseElement: container, onDiscard } = renderSheet({ ticketTypes: [PUBLIC_2D], onSell })
    fillPerson()
    attachProof(container)
    fireEvent.click(submitButton())
    const alert = await screen.findByRole('alert')
    fireEvent.click(within(alert).getByRole('button', { name: 'Descartar venta' }))
    await waitFor(() => expect(onDiscard).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('un comprobante que no sirve se marca en el campo, no arriba del botón', async () => {
    const onSell = vi.fn().mockResolvedValue({
      error: 'El comprobante pesa más de 2 MB.',
      stage: 'validate',
      canDiscard: false,
    })
    const { baseElement: container } = renderSheet({ ticketTypes: [PUBLIC_2D], onSell })
    fillPerson()
    attachProof(container)
    fireEvent.click(submitButton())
    expect(await screen.findByText('El comprobante pesa más de 2 MB.')).toBeTruthy()
    expect(container.querySelector('.door-sale__error')).toBeNull()
  })

  it('retoma una venta sin terminar con sus datos y sin pedir otra foto', async () => {
    const getDraft = vi.fn(() => ({
      payload: {
        eventSlug: 'pitbull-classic-2026',
        attendees: [{ fullName: 'Juana Pérez', dni: '30111222', ticketTypeId: 'type-coach-1d' }],
        buyer: { name: 'Juana Pérez', email: 'juana@example.com' },
        manualPaymentChannel: 'bank_transfer',
      },
      created: true,
      proofUploaded: true,
    }))
    const { onSell } = renderSheet({ getDraft })
    expect(screen.getByText(/Quedó una venta sin terminar/)).toBeTruthy()
    expect(screen.getByLabelText('Nombre y apellido').value).toBe('Juana Pérez')
    expect(screen.getByRole('radio', { name: /ENTRENADOR 1 DÍA/ }).checked).toBe(true)
    fireEvent.click(submitButton())
    await waitFor(() => expect(onSell).toHaveBeenCalledTimes(1))
    expect(onSell.mock.calls[0][1]).toBeNull()
  })

  it('descartar el borrador limpia el formulario', async () => {
    const getDraft = vi.fn(() => ({
      payload: {
        eventSlug: 'pitbull-classic-2026',
        attendees: [{ fullName: 'Juana Pérez', dni: '30111222', ticketTypeId: 'type-coach-1d' }],
        buyer: { name: 'Juana Pérez', email: 'juana@example.com' },
        manualPaymentChannel: 'cash_pitbull',
      },
      created: true,
      proofUploaded: false,
    }))
    const { onDiscard } = renderSheet({ getDraft })
    fireEvent.click(screen.getByRole('button', { name: 'Descartar y empezar de nuevo' }))
    await waitFor(() => expect(onDiscard).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByLabelText('Nombre y apellido').value).toBe(''))
    expect(screen.queryByText(/Quedó una venta sin terminar/)).toBeNull()
  })

  it('mientras está abierta la puerta queda ocupada y al cerrarse se libera', () => {
    const { unmount } = renderSheet({ ticketTypes: [PUBLIC_2D] })
    expect(acquireDoorBusy).toHaveBeenCalledTimes(1)
    expect(release).not.toHaveBeenCalled()
    unmount()
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('sin entradas activas lo dice y no deja vender', () => {
    renderSheet({ ticketTypes: [INACTIVE] })
    expect(screen.getByText('No hay entradas a la venta para este evento.')).toBeTruthy()
    expect(submitButton().disabled).toBe(true)
  })

  describe('eficiencia en la fila', () => {
    it('al elegir la foto ya se comprime en segundo plano', async () => {
      const { onPrepareProof, baseElement } = renderSheet({ ticketTypes: [PUBLIC_2D] })
      const file = attachProof(baseElement)
      await waitFor(() => expect(onPrepareProof).toHaveBeenCalledWith(file))
    })

    it('una foto que no sirve se avisa al elegirla, sin esperar a Habilitar', async () => {
      const onPrepareProof = vi
        .fn()
        .mockRejectedValue(new Error('El archivo supera el límite de 2 MB.'))
      const { onSell, baseElement } = renderSheet({ ticketTypes: [PUBLIC_2D], onPrepareProof })
      attachProof(baseElement)
      expect(await screen.findByText('El archivo supera el límite de 2 MB.')).toBeTruthy()
      expect(onSell).not.toHaveBeenCalled()
    })

    it('el DNI va primero: Enter pasa al nombre y después al mail, sin enviar', () => {
      const { onSell } = renderSheet({ ticketTypes: [PUBLIC_2D] })
      const name = screen.getByLabelText('Nombre y apellido')
      const dni = screen.getByLabelText('DNI')
      const inputs = [...document.querySelectorAll('.door-sale__form input:not([type])')]
      expect(inputs.indexOf(dni)).toBeLessThan(inputs.indexOf(name))
      expect(dni.getAttribute('enterkeyhint')).toBe('next')
      fireEvent.keyDown(dni, { key: 'Enter' })
      expect(document.activeElement).toBe(name)
      fireEvent.keyDown(name, { key: 'Enter' })
      expect(document.activeElement).toBe(screen.getByLabelText('Email'))
      expect(onSell).not.toHaveBeenCalled()
    })

    it('un DNI que ya figura completa el nombre y avisa qué pasa (12/12)', async () => {
      const findPerson = vi.fn().mockResolvedValue({
        status: 'transfer_no_proof',
        name: 'Lucía Paz',
        emailHint: 'lu•••@gmail.com',
      })
      renderSheet({ ticketTypes: [PUBLIC_2D], findPerson })
      fireEvent.change(screen.getByLabelText('DNI'), { target: { value: '40999888' } })
      await waitFor(() =>
        expect(screen.getByLabelText('Nombre y apellido').value).toBe('Lucía Paz'),
      )
      expect(screen.getByText('Lucía Paz ya compró por transferencia')).toBeTruthy()
      expect(screen.getByText('Mail de su compra: lu•••@gmail.com')).toBeTruthy()
      expect(findPerson).toHaveBeenCalledTimes(1)
      expect(findPerson.mock.calls[0].slice(0, 2)).toEqual(['pitbull-classic-2026', '40999888'])
      // Otro DNI: el aviso anterior se va.
      fireEvent.change(screen.getByLabelText('DNI'), { target: { value: '4099988' } })
      expect(screen.queryByText('Lucía Paz ya compró por transferencia')).toBeNull()
    })

    it('el nombre ya escrito no se pisa, y un DNI incompleto no se consulta', async () => {
      const findPerson = vi.fn().mockResolvedValue({
        status: 'unpaid',
        name: 'Lucía Paz',
        emailHint: null,
      })
      renderSheet({ ticketTypes: [PUBLIC_2D], findPerson })
      fireEvent.change(screen.getByLabelText('Nombre y apellido'), {
        target: { value: 'Lucia P.' },
      })
      fireEvent.change(screen.getByLabelText('DNI'), { target: { value: '409998' } })
      fireEvent.change(screen.getByLabelText('DNI'), { target: { value: '40999888' } })
      expect(await screen.findByText('Lucía Paz empezó una compra y no la pagó')).toBeTruthy()
      expect(screen.getByLabelText('Nombre y apellido').value).toBe('Lucia P.')
      expect(findPerson).toHaveBeenCalledTimes(1)
    })

    it('un competidor lleva a «Atleta» con un toque', async () => {
      const findPerson = vi.fn().mockResolvedValue({
        status: 'athlete',
        name: 'Valeria Núñez',
        emailHint: null,
      })
      renderSheet({ ticketTypes: [PUBLIC_2D, COACH_1D], findPerson })
      fireEvent.change(screen.getByLabelText('DNI'), { target: { value: '30111222' } })
      fireEvent.click(await screen.findByRole('button', { name: 'Buscarlo como atleta' }))
      expect(screen.getByRole('radio', { name: /^Atleta/ }).checked).toBe(true)
    })

    it('un dominio mal tipeado se corrige con un toque (12/12)', () => {
      renderSheet({ ticketTypes: [PUBLIC_2D] })
      const email = screen.getByLabelText('Email')
      fireEvent.change(email, { target: { value: 'juana@gmial.com' } })
      fireEvent.click(screen.getByRole('button', { name: /juana@gmail\.com/ }))
      expect(email.value).toBe('juana@gmail.com')
      expect(screen.queryByRole('button', { name: /Quisiste decir/ })).toBeNull()
    })

    it('el atajo de dominio completa el mail', () => {
      renderSheet({ ticketTypes: [PUBLIC_2D] })
      const email = screen.getByLabelText('Email')
      fireEvent.change(email, { target: { value: 'juana' } })
      fireEvent.click(screen.getByRole('button', { name: '@gmail.com' }))
      expect(email.value).toBe('juana@gmail.com')
      // Con el dominio completo, los atajos se van.
      expect(screen.queryByRole('button', { name: '@gmail.com' })).toBeNull()
    })

    it('el atajo reemplaza un dominio a medio escribir', () => {
      renderSheet({ ticketTypes: [PUBLIC_2D] })
      const email = screen.getByLabelText('Email')
      fireEvent.change(email, { target: { value: 'juana@hot' } })
      fireEvent.click(screen.getByRole('button', { name: '@hotmail.com' }))
      expect(email.value).toBe('juana@hotmail.com')
    })

    it('Otra entrada deja el foco en el DNI para la próxima persona', async () => {
      renderSheet({ ticketTypes: [PUBLIC_2D] })
      fillPerson()
      fireEvent.click(screen.getByRole('radio', { name: /Efectivo/ }))
      fireEvent.click(submitButton())
      fireEvent.click(await screen.findByRole('button', { name: 'Otra entrada' }))
      await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('DNI')))
    })
  })
  describe('alta sin cargo (entrenador o espectador)', () => {
    const COURTESY = {
      approved: true,
      order: { id: 'order-c', amount: 0, currency: 'ARS', manualPaymentChannel: 'courtesy' },
      tickets: [
        {
          id: 'tc-2',
          attendeeName: 'Sofía Entrenadora',
          gateCode: 'R8T-4ZX',
          qrToken: 'qr-coach',
          credentialLabel: 'ENTRENADOR',
          isPrimaryCredential: false,
        },
        {
          id: 'tc-1',
          attendeeName: 'Sofía Entrenadora',
          gateCode: 'R8T-3QW',
          qrToken: 'qr-spectator',
          credentialLabel: 'Espectador',
          isPrimaryCredential: true,
        },
      ],
    }

    it('sin onCourtesy no se ofrece "Sin cargo"', () => {
      renderSheet()
      expect(screen.queryByRole('radio', { name: /Sin cargo/ })).toBeNull()
    })

    it('habilita sin mail, sin comprobante ni precio, y no pasa por onSell', async () => {
      const onCourtesy = vi.fn().mockResolvedValue(COURTESY)
      const { onSell } = renderSheet({ onCourtesy })
      pickCoach()
      fireEvent.click(screen.getByRole('radio', { name: /ENTRENADOR 1 DÍA/ }))
      fireEvent.click(screen.getByRole('radio', { name: /Sin cargo/ }))
      expect(screen.queryByText('Sacar foto')).toBeNull()
      expect(screen.queryByText(/25\.000/)).toBeNull()
      fillPerson({ name: 'Sofía Entrenadora', dni: '28444555', email: '' })
      fireEvent.click(submitButton())
      await waitFor(() => expect(onCourtesy).toHaveBeenCalledTimes(1))
      expect(onCourtesy).toHaveBeenCalledWith({
        eventSlug: 'pitbull-classic-2026',
        ticketTypeId: 'type-coach-1d',
        guest: { fullName: 'Sofía Entrenadora', dni: '28444555', email: '' },
      })
      expect(onSell).not.toHaveBeenCalled()
    })

    it('muestra los dos QR del entrenador, el de espectador primero', async () => {
      renderSheet({ onCourtesy: vi.fn().mockResolvedValue(COURTESY) })
      pickCoach()
      fireEvent.click(screen.getByRole('radio', { name: /ENTRENADOR 1 DÍA/ }))
      fireEvent.click(screen.getByRole('radio', { name: /Sin cargo/ }))
      fillPerson({ name: 'Sofía Entrenadora', dni: '28444555', email: '' })
      fireEvent.click(submitButton())
      const labels = await screen.findAllByText(/^QR /)
      expect(labels.map((node) => node.textContent)).toEqual(['QR Espectador', 'QR ENTRENADOR'])
      expect(screen.getByText('R8T-3QW')).toBeTruthy()
      expect(screen.getByText('R8T-4ZX')).toBeTruthy()
      expect(screen.getByText(/Sin mail/)).toBeTruthy()
    })

    it('un mail mal escrito igual se marca', async () => {
      const onCourtesy = vi.fn()
      renderSheet({ onCourtesy })
      pickCoach()
      fireEvent.click(screen.getByRole('radio', { name: /ENTRENADOR 1 DÍA/ }))
      fireEvent.click(screen.getByRole('radio', { name: /Sin cargo/ }))
      fillPerson({ name: 'Sofía Entrenadora', dni: '28444555', email: 'sofi@' })
      fireEvent.click(submitButton())
      await waitFor(() =>
        expect(screen.getByLabelText('Email').getAttribute('aria-invalid')).toBe('true'),
      )
      expect(onCourtesy).not.toHaveBeenCalled()
    })

    it('si ya tiene entrada, el error del servidor se ve sin ofrecer descartar', async () => {
      renderSheet({
        onCourtesy: vi.fn().mockResolvedValue({
          error: 'Esta persona ya tiene una entrada para este evento: buscala por DNI.',
        }),
      })
      pickCoach()
      fireEvent.click(screen.getByRole('radio', { name: /ENTRENADOR 1 DÍA/ }))
      fireEvent.click(screen.getByRole('radio', { name: /Sin cargo/ }))
      fillPerson({ name: 'Sofía Entrenadora', dni: '28444555', email: '' })
      fireEvent.click(submitButton())
      const alert = await screen.findByRole('alert')
      expect(alert.textContent).toMatch(/ya tiene una entrada/)
      expect(within(alert).queryByRole('button')).toBeNull()
    })
  })
})
