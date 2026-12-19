import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { ThemeProvider } from '../src/providers/ThemeProvider.jsx'
import DoorQueueButton from '../src/components/admin/DoorQueueButton.jsx'
import DoorQueueSheet from '../src/components/admin/DoorQueueSheet.jsx'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const ORDER = {
  id: 'o-1',
  kind: 'proof',
  reference: 'TORD-AB12CD',
  buyerName: 'Camila Rearte',
  amount: 20000,
  currency: 'ARS',
  proofUploadedAt: new Date().toISOString(),
  attendees: [{ name: 'Camila Rearte', dniTail: '•••222', ticketType: 'PÚBLICO GENERAL 2 DÍAS' }],
}

function queue(orders, dniStatus = null) {
  return { orders, dniStatus }
}

function renderSheet(props = {}) {
  const handlers = {
    loadQueue: vi.fn(async () => queue([ORDER])),
    enableOrder: vi.fn(async () => ({ approved: true })),
    proofUrl: (id) => `/proof/${id}`,
    onClose: vi.fn(),
    ...props,
  }
  render(
    <ThemeProvider>
      <I18nProvider>
        <DoorQueueSheet eventSlug="pitbull-classic-2026" eventTitle="Pitbull" {...handlers} />
      </I18nProvider>
    </ThemeProvider>,
  )
  return handlers
}

describe('DoorQueueSheet', () => {
  it('lista las compras que esperan, con DNI enmascarado y monto', async () => {
    const { loadQueue } = renderSheet()
    const row = await screen.findByRole('button', { name: /^Camila Rearte/ })
    expect(row.textContent).toContain('•••222')
    expect(row.textContent).toMatch(/20\.000/)
    expect(loadQueue).toHaveBeenCalledWith('pitbull-classic-2026', '', expect.anything())
  })

  it('no busca un DNI a medio tipear y avisa que falta', async () => {
    const { loadQueue } = renderSheet()
    await screen.findByRole('button', { name: /Camila Rearte/ })
    loadQueue.mockClear()
    fireEvent.change(screen.getByLabelText('DNI, nombre, mail o código'), {
      target: { value: '3011' },
    })
    expect(await screen.findByText('Escribí el DNI completo (6 a 8 números).')).toBeTruthy()
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(loadQueue).not.toHaveBeenCalled()
  })

  it('busca por DNI completo', async () => {
    const { loadQueue } = renderSheet()
    await screen.findByRole('button', { name: /Camila Rearte/ })
    fireEvent.change(screen.getByLabelText('DNI, nombre, mail o código'), {
      target: { value: '30111222' },
    })
    await waitFor(() =>
      expect(loadQueue).toHaveBeenLastCalledWith(
        'pitbull-classic-2026',
        '30111222',
        expect.anything(),
      ),
    )
  })

  it('buscando, si hay una sola compra para aprobar la deja abierta con su botón', async () => {
    const { enableOrder } = renderSheet()
    await screen.findByRole('button', { name: /^Camila Rearte/ })
    expect(screen.queryByRole('button', { name: 'Aprobar y enviar QR' })).toBeNull()
    fireEvent.change(screen.getByLabelText('DNI, nombre, mail o código'), {
      target: { value: '30111222' },
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Aprobar y enviar QR' }))
    await waitFor(() => expect(enableOrder).toHaveBeenCalledWith('o-1', {}))
  })

  it('buscando, con dos compras no abre ninguna sola', async () => {
    const other = { ...ORDER, id: 'o-2', buyerName: 'Camila Ríos', attendees: [] }
    renderSheet({ loadQueue: vi.fn(async () => queue([ORDER, other])) })
    await screen.findByRole('button', { name: /^Camila Rearte/ })
    fireEvent.change(screen.getByLabelText('DNI, nombre, mail o código'), {
      target: { value: 'camila' },
    })
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(screen.queryByRole('button', { name: 'Aprobar y enviar QR' })).toBeNull()
    for (const row of screen.getAllByRole('button', { name: /^Camila/ })) {
      expect(row.getAttribute('aria-expanded')).toBe('false')
    }
  })

  it('buscando, una ya aprobada no se abre sola', async () => {
    const approved = { ...ORDER, kind: 'approved', emailHint: 'ca•••@gmail.com' }
    renderSheet({ loadQueue: vi.fn(async (_slug, query) => queue(query ? [approved] : [ORDER])) })
    await screen.findByRole('button', { name: /^Camila Rearte/ })
    fireEvent.change(screen.getByLabelText('DNI, nombre, mail o código'), {
      target: { value: 'camila' },
    })
    await new Promise((resolve) => setTimeout(resolve, 600))
    for (const row of screen.getAllByRole('button', { name: /^Camila Rearte/ })) {
      expect(row.getAttribute('aria-expanded')).toBe('false')
    }
  })

  it('al tocarla muestra el comprobante y la habilita', async () => {
    const { enableOrder } = renderSheet()
    fireEvent.click(await screen.findByRole('button', { name: /Camila Rearte/ }))
    expect(
      screen.getByRole('img', { name: 'Comprobante de Camila Rearte' }).getAttribute('src'),
    ).toBe('/proof/o-1')
    fireEvent.click(screen.getByRole('button', { name: 'Aprobar y enviar QR' }))
    await waitFor(() => expect(enableOrder).toHaveBeenCalledWith('o-1', {}))
    expect(
      await screen.findByText('Camila Rearte: aprobada. El QR le llega por mail; ya puede pasar.'),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Camila Rearte/ })).toBeNull()
  })

  it('un DNI de 6 cifras también se busca', async () => {
    const { loadQueue } = renderSheet()
    await screen.findByRole('button', { name: /Camila Rearte/ })
    fireEvent.change(screen.getByLabelText('DNI, nombre, mail o código'), {
      target: { value: '611222' },
    })
    await waitFor(() =>
      expect(loadQueue).toHaveBeenLastCalledWith(
        'pitbull-classic-2026',
        '611222',
        expect.anything(),
      ),
    )
  })

  it('habilitada: vacía el buscador y un refresco viejo no la trae de vuelta', async () => {
    const { loadQueue } = renderSheet()
    await screen.findByRole('button', { name: /Camila Rearte/ })
    const search = screen.getByLabelText('DNI, nombre, mail o código')
    fireEvent.change(search, { target: { value: '30111222' } })
    await waitFor(() =>
      expect(loadQueue).toHaveBeenLastCalledWith(
        'pitbull-classic-2026',
        '30111222',
        expect.anything(),
      ),
    )
    // Una sola compra para ese DNI: queda abierta, sin otro toque.
    fireEvent.click(await screen.findByRole('button', { name: 'Aprobar y enviar QR' }))
    await screen.findByText('Camila Rearte: aprobada. El QR le llega por mail; ya puede pasar.')
    expect(search.value).toBe('')
    // La lista sin filtro vuelve con la orden todavía pendiente (salió antes).
    await waitFor(() =>
      expect(loadQueue).toHaveBeenLastCalledWith('pitbull-classic-2026', '', expect.anything()),
    )
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('button', { name: /^Camila Rearte/ })).toBeNull()
  })

  it('si el servidor no la habilita, muestra su motivo y la deja en la lista', async () => {
    renderSheet({
      enableOrder: vi.fn(async () => {
        throw Object.assign(new Error('Esta compra ya no se puede habilitar desde la puerta.'), {
          status: 409,
        })
      }),
    })
    fireEvent.click(await screen.findByRole('button', { name: /Camila Rearte/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Aprobar y enviar QR' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Esta compra ya no se puede habilitar desde la puerta.')
    expect(screen.getByRole('button', { name: /Camila Rearte/ })).toBeTruthy()
  })

  it('«No coincide» la saca de la vista sin rechazarla', async () => {
    const { enableOrder } = renderSheet()
    fireEvent.click(await screen.findByRole('button', { name: /Camila Rearte/ }))
    fireEvent.click(screen.getByRole('button', { name: 'No coincide' }))
    expect(screen.queryByRole('button', { name: /^Camila Rearte/ })).toBeNull()
    expect(
      screen.getByText('Las que no coinciden quedan pendientes: las revisa Finanzas.'),
    ).toBeTruthy()
    expect(enableOrder).not.toHaveBeenCalled()
  })

  it('sin compras explica cómo llegan', async () => {
    renderSheet({ loadQueue: vi.fn(async () => queue([])) })
    expect(await screen.findByText('No hay compras esperando aprobación.')).toBeTruthy()
  })

  it('si la lista no carga, ofrece reintentar', async () => {
    const loadQueue = vi
      .fn()
      .mockRejectedValueOnce(new Error('red'))
      .mockResolvedValue(queue([ORDER]))
    renderSheet({ loadQueue })
    const alert = await screen.findByRole('alert')
    fireEvent.click(within(alert).getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByRole('button', { name: /Camila Rearte/ })).toBeTruthy()
  })

  /**
   * 12/12: la fila sólo tiene transferencias con foto. Quien compró para pagar
   * en efectivo o no subió la foto salía como "no hay una compra".
   */
  async function searchDni(value, dniStatus) {
    const loadQueue = vi.fn(async (_slug, query) => (query ? queue([], dniStatus) : queue([ORDER])))
    renderSheet({ loadQueue })
    await screen.findByRole('button', { name: /Camila Rearte/ })
    fireEvent.change(screen.getByLabelText('DNI, nombre, mail o código'), {
      target: { value },
    })
    return screen.findByRole('group', { name: /DNI/ })
  }

  it('DNI con compra para pagar en efectivo: se cobra acá, con el monto', async () => {
    const card = await searchDni('40999888', {
      status: 'cash_pending',
      name: 'Lucía Paz',
      amount: 25000,
      currency: 'ARS',
    })
    expect(card.textContent).toContain('Lucía Paz compró para pagar en efectivo')
    expect(card.textContent).toMatch(/25\.000/)
    expect(card.textContent).toContain('tocá «Cobré»')
    expect(screen.queryByText(/No hay una compra/)).toBeNull()
  })

  it('DNI con transferencia sin foto: se aprueba acá, la foto es opcional', async () => {
    const card = await searchDni('40999888', {
      status: 'transfer_no_proof',
      name: 'Lucía Paz',
      amount: 25000,
      currency: 'ARS',
    })
    expect(card.textContent).toContain('no subió el comprobante')
    expect(card.textContent).toContain('la foto es opcional')
  })

  it('DNI que ya tiene entrada: no hay nada que habilitar', async () => {
    const card = await searchDni('40999888', { status: 'has_ticket', name: 'Lucía Paz' })
    expect(card.textContent).toContain('Lucía Paz ya tiene su entrada')
  })

  it('DNI de un competidor: entra con su credencial de atleta', async () => {
    const card = await searchDni('40999888', { status: 'athlete', name: 'Tomás Gil' })
    expect(card.textContent).toContain('Tomás Gil es competidor')
  })

  it('DNI con compra sin pagar o cerrada: vender desde «Entrada»', async () => {
    let card = await searchDni('40999888', { status: 'unpaid', name: 'Lucía Paz' })
    expect(card.textContent).toContain('«Entrada»')
    cleanup()
    card = await searchDni('40999888', { status: 'closed', name: 'Lucía Paz' })
    expect(card.textContent).toContain('ya no está vigente')
  })

  it('DNI que nadie usó: lo dice y sugiere buscar por nombre', async () => {
    const card = await searchDni('40999888', { status: 'none' })
    expect(card.textContent).toContain('Nadie compró con el DNI 40999888')
    expect(card.textContent).toContain('por nombre')
  })

  it('sin la explicación del servidor sigue el «no hay una compra» de siempre', async () => {
    renderSheet({
      loadQueue: vi.fn(async (_slug, query) => (query ? queue([]) : queue([ORDER]))),
    })
    await screen.findByRole('button', { name: /Camila Rearte/ })
    fireEvent.change(screen.getByLabelText('DNI, nombre, mail o código'), {
      target: { value: 'Pérez' },
    })
    expect(await screen.findByText('No hay una compra con «Pérez».')).toBeTruthy()
  })
})

describe('Aprobar QRs: efectivo, sin comprobante y aprobadas', () => {
  const CASH = {
    ...ORDER,
    id: 'o-cash',
    kind: 'cash',
    proofUploadedAt: null,
    createdAt: new Date().toISOString(),
    attendees: [{ name: 'Jimena Quiroga', dniTail: '•••106', ticketType: 'PG 2 DÍAS' }],
  }
  const BARE = {
    ...ORDER,
    id: 'o-bare',
    kind: 'no_proof',
    proofUploadedAt: null,
    createdAt: new Date().toISOString(),
    attendees: [{ name: 'Juan Pérez', dniTail: '•••234', ticketType: 'ENTRENADOR 1 DÍA' }],
  }
  const DONE = {
    ...ORDER,
    id: 'o-done',
    kind: 'approved',
    emailHint: 'so•••@gmail.com',
    attendees: [{ name: 'Sofía Ramírez', dniTail: '•••728', ticketType: 'PG 2 DÍAS' }],
  }

  it('los filtros cuentan cada tipo y muestran solo ese', async () => {
    renderSheet({ loadQueue: vi.fn(async () => queue([ORDER, CASH, BARE])) })
    await screen.findByRole('button', { name: /Jimena Quiroga/ })
    const cash = screen.getByRole('button', { name: 'Efectivo 1' })
    expect(screen.getByRole('button', { name: 'Todas 3' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
    fireEvent.click(cash)
    expect(cash.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /Jimena Quiroga/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Camila Rearte/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Juan Pérez/ })).toBeNull()
  })

  it('efectivo: «Cobré · aprobar» manda cashCollected', async () => {
    const { enableOrder } = renderSheet({ loadQueue: vi.fn(async () => queue([CASH])) })
    fireEvent.click(await screen.findByRole('button', { name: /Jimena Quiroga/ }))
    expect(screen.getByText(/Cobrale .*20\.000.* en efectivo y aprobá\./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Cobré .*20\.000.* · aprobar$/ }))
    await waitFor(() => expect(enableOrder).toHaveBeenCalledWith('o-cash', { cashCollected: true }))
    expect(
      await screen.findByText('Jimena Quiroga: aprobada. El QR le llega por mail; ya puede pasar.'),
    ).toBeTruthy()
  })

  // 12/12: un efectivo de varias entradas se cobra y se habilita junto; la
  // confirmación nombra a todos los que ya pueden pasar.
  it('efectivo de un grupo: cobra el total, habilita todas y las nombra', async () => {
    const group = {
      ...CASH,
      id: 'o-familia',
      buyerName: 'Bruno Ferreyra',
      amount: 75000,
      boughtByQuery: true,
      attendees: ['Lucía Ferreyra', 'Ana Rossi', 'Tomás Ferreyra'].map((name) => ({
        name,
        dniTail: '•••123',
        ticketType: 'PÚBLICO GENERAL 1 DÍA',
      })),
    }
    const { enableOrder } = renderSheet({ loadQueue: vi.fn(async () => queue([group])) })
    const row = await screen.findByRole('button', { name: /Lucía Ferreyra/ })
    expect(row.textContent).toContain('Compra de Bruno Ferreyra · 3 entradas')
    // El grupo se resume por tipo; el DNI de cada uno está en la lista de abajo.
    expect(row.textContent).toContain('3 × PÚBLICO GENERAL 1 DÍA')
    expect(row.textContent).not.toContain('•••123')
    fireEvent.click(row)
    expect(screen.getByText(/Cobrale .*75\.000.* en efectivo: son 3 entradas, se habilitan todas juntas\./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Cobré .*75\.000.* · habilitar 3 entradas$/ }))
    await waitFor(() => expect(enableOrder).toHaveBeenCalledWith('o-familia', { cashCollected: true }))
    expect(
      await screen.findByText(
        '3 entradas habilitadas: Lucía Ferreyra, Ana Rossi y Tomás Ferreyra. Los QR le llegan por mail a quien compró; ya pueden pasar.',
      ),
    ).toBeTruthy()
  })

  it('sin comprobante y sin foto: aprueba como vista en el celular', async () => {
    const uploadProof = vi.fn()
    const { enableOrder } = renderSheet({
      loadQueue: vi.fn(async () => queue([BARE])),
      uploadProof,
    })
    fireEvent.click(await screen.findByRole('button', { name: /Juan Pérez/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Aprobar y enviar QR' }))
    await waitFor(() => expect(enableOrder).toHaveBeenCalledWith('o-bare', { withoutProof: true }))
    expect(uploadProof).not.toHaveBeenCalled()
  })

  it('sin comprobante con foto: la sube y aprueba con esa ruta', async () => {
    const uploadProof = vi.fn(async () => 'o-bare/puerta.jpg')
    const { enableOrder } = renderSheet({
      loadQueue: vi.fn(async () => queue([BARE])),
      uploadProof,
    })
    fireEvent.click(await screen.findByRole('button', { name: /Juan Pérez/ }))
    const file = new File(['x'], 'pantalla.jpg', { type: 'image/jpeg' })
    fireEvent.change(screen.getByLabelText('Sacar foto'), { target: { files: [file] } })
    expect(await screen.findByText('Foto lista: pantalla.jpg')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Aprobar y enviar QR' }))
    await waitFor(() =>
      expect(enableOrder).toHaveBeenCalledWith('o-bare', { proofPath: 'o-bare/puerta.jpg' }),
    )
    expect(uploadProof).toHaveBeenCalledWith('o-bare', file)
  })

  it('si la foto no sube, no aprueba y lo dice', async () => {
    const { enableOrder } = renderSheet({
      loadQueue: vi.fn(async () => queue([BARE])),
      uploadProof: vi.fn(async () => {
        throw new Error('El archivo supera el límite de 2 MB.')
      }),
    })
    fireEvent.click(await screen.findByRole('button', { name: /Juan Pérez/ }))
    const file = new File(['x'], 'pantalla.jpg', { type: 'image/jpeg' })
    fireEvent.change(screen.getByLabelText('Sacar foto'), { target: { files: [file] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Aprobar y enviar QR' }))
    expect((await screen.findByRole('alert')).textContent).toContain('2 MB')
    expect(enableOrder).not.toHaveBeenCalled()
  })

  it('buscando, una aprobada se puede reenviar', async () => {
    const resendOrder = vi.fn(async () => ({ mail: 'sent', emailHint: 'so•••@gmail.com' }))
    const loadQueue = vi.fn(async (_slug, query) => queue(query ? [DONE] : []))
    renderSheet({ loadQueue, resendOrder })
    await screen.findByText('No hay compras esperando aprobación.')
    fireEvent.change(screen.getByLabelText('DNI, nombre, mail o código'), {
      target: { value: 'sofia' },
    })
    expect(await screen.findByRole('region', { name: 'Ya aprobadas' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Sofía Ramírez/ }))
    expect(screen.getByText('Ya está aprobada. El QR se mandó a so•••@gmail.com.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Reenviar QR' }))
    await waitFor(() => expect(resendOrder).toHaveBeenCalledWith('o-done'))
    expect(
      await screen.findByText('QR reenviado a so•••@gmail.com. Que revise también spam.'),
    ).toBeTruthy()
  })

  // 12/12, pedido del usuario: si el mail no llega, la puerta le pasa la
  // entrada en PDF por WhatsApp.
  const PASS = {
    orderId: 'o-done',
    ticketId: 'tkt-1',
    attendeeName: 'Sofía Ramírez',
    attendeeDni: '30111222',
    ticketCode: 'TCK-00000412',
    gateCode: 'PHU-SUA',
    qrToken: 'qr-token-1',
    ticketTypeName: 'PÚBLICO GENERAL 2 DÍAS',
    accessDays: [{ label: 'Día 1', date: '2026-12-12', dayIndex: 0 }],
  }

  const FILES = [{ blob: new Blob(['img'], { type: 'image/png' }), filename: 'entrada-sofia.png' }]

  function shareHandlers(overrides = {}) {
    return {
      fetchPasses: vi.fn(async () => [PASS]),
      prepareFiles: vi.fn(async () => FILES),
      shareReady: vi.fn(async () => true),
      saveFiles: vi.fn(async () => {}),
      canShare: () => true,
      ...overrides,
    }
  }

  async function openApproved(handlers) {
    const loadQueue = vi.fn(async (_slug, query) => queue(query ? [DONE] : []))
    renderSheet({ loadQueue, ...handlers })
    await screen.findByText('No hay compras esperando aprobación.')
    fireEvent.change(screen.getByLabelText('DNI, nombre, mail o código'), {
      target: { value: 'sofia' },
    })
    fireEvent.click(await screen.findByRole('button', { name: /^Sofía Ramírez/ }))
  }

  it('una aprobada se arma como imagen y se envía con un toque aparte', async () => {
    const handlers = shareHandlers()
    await openApproved(handlers)
    fireEvent.click(screen.getByRole('button', { name: 'Compartir entrada' }))
    await waitFor(() => expect(handlers.fetchPasses).toHaveBeenCalledWith('o-done'))
    await waitFor(() => expect(handlers.prepareFiles).toHaveBeenCalledTimes(1))
    const request = handlers.prepareFiles.mock.calls[0][0]
    expect(request).toMatchObject({ format: 'png', prepare: true })
    expect(request.items[0].qrText).toContain('qr-token-1')
    expect(request.items[0].props.holder).toBe('Sofía Ramírez')
    // La entrada circula por chats: el DNI va enmascarado.
    expect(request.items[0].props.holderDocument).not.toContain('30111222')
    const panel = await screen.findByRole('region', { name: 'Compartir entrada' })
    expect(within(panel).getByText('La entrada de Sofía Ramírez está lista.')).toBeTruthy()
    // Armar no comparte: el envío espera su propio toque.
    expect(handlers.shareReady).not.toHaveBeenCalled()
    fireEvent.click(within(panel).getByRole('button', { name: 'Enviar por WhatsApp' }))
    await waitFor(() => expect(handlers.shareReady).toHaveBeenCalledWith(FILES, { title: 'Pitbull' }))
  })

  it('se puede mandar en PDF en vez de imagen', async () => {
    const handlers = shareHandlers()
    await openApproved(handlers)
    fireEvent.click(screen.getByRole('button', { name: 'Compartir entrada' }))
    const panel = await screen.findByRole('region', { name: 'Compartir entrada' })
    fireEvent.click(await within(panel).findByRole('button', { name: 'Mandar en PDF' }))
    await waitFor(() => expect(handlers.prepareFiles).toHaveBeenCalledTimes(2))
    expect(handlers.prepareFiles.mock.calls[1][0].format).toBe('pdf')
    expect(await within(panel).findByRole('button', { name: 'Mandar como imagen' })).toBeTruthy()
  })

  it('sin hoja de compartir (computadora) ofrece descargar', async () => {
    const handlers = shareHandlers({ canShare: () => false })
    await openApproved(handlers)
    fireEvent.click(screen.getByRole('button', { name: 'Compartir entrada' }))
    const panel = await screen.findByRole('region', { name: 'Compartir entrada' })
    await within(panel).findByText('La entrada de Sofía Ramírez está lista.')
    expect(within(panel).queryByRole('button', { name: 'Enviar por WhatsApp' })).toBeNull()
    fireEvent.click(within(panel).getByRole('button', { name: 'Descargar' }))
    await waitFor(() => expect(handlers.saveFiles).toHaveBeenCalledWith(FILES))
  })

  it('si compartir no sale, descarga igual', async () => {
    const handlers = shareHandlers({ shareReady: vi.fn(async () => false) })
    await openApproved(handlers)
    fireEvent.click(screen.getByRole('button', { name: 'Compartir entrada' }))
    const panel = await screen.findByRole('region', { name: 'Compartir entrada' })
    fireEvent.click(await within(panel).findByRole('button', { name: 'Enviar por WhatsApp' }))
    await waitFor(() => expect(handlers.saveFiles).toHaveBeenCalledWith(FILES))
  })

  it('recién aprobada, se comparte desde el aviso', async () => {
    const handlers = shareHandlers({
      fetchPasses: vi.fn(async () => [{ ...PASS, orderId: 'o-1', attendeeName: 'Camila Rearte' }]),
    })
    renderSheet(handlers)
    fireEvent.click(await screen.findByRole('button', { name: /^Camila Rearte/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Aprobar y enviar QR' }))
    const done = await screen.findByRole('list', { name: 'Aprobadas recién' })
    fireEvent.click(within(done).getByRole('button', { name: 'Compartir entrada de Camila Rearte' }))
    await waitFor(() => expect(handlers.fetchPasses).toHaveBeenCalledWith('o-1'))
    expect(await screen.findByText('La entrada de Camila Rearte está lista.')).toBeTruthy()
  })

  it('desde la lista de accesos abre ya armando la entrada', async () => {
    const handlers = shareHandlers()
    renderSheet({ ...handlers, initialQuery: 'TORD-AB12CD', initialShareOrderId: 'o-done' })
    await waitFor(() => expect(handlers.fetchPasses).toHaveBeenCalledWith('o-done'))
    expect(await screen.findByText('La entrada de Sofía Ramírez está lista.')).toBeTruthy()
  })

  it('sin QR para compartir lo dice y no arma nada', async () => {
    const handlers = shareHandlers({ fetchPasses: vi.fn(async () => []) })
    await openApproved(handlers)
    fireEvent.click(screen.getByRole('button', { name: 'Compartir entrada' }))
    expect((await screen.findByRole('alert')).textContent).toContain('no tiene una entrada con QR vigente')
    expect(handlers.prepareFiles).not.toHaveBeenCalled()
  })

  // 13/12: 23 de 42 pendientes del Pitbull repetían una compra ya aprobada.
  it('posible duplicada: lo marca, dice cuál es la aprobada y rechaza con el motivo listo', async () => {
    const rejectOrder = vi.fn(async () => ({ orderId: 'o-1', status: 'rechazado' }))
    const duplicate = {
      ...ORDER,
      duplicateOf: {
        reference: 'TORD-0000AAAA1111BBBB',
        createdAt: new Date().toISOString(),
        total: 1,
        entered: 1,
      },
    }
    renderSheet({ rejectOrder, loadQueue: vi.fn(async () => queue([duplicate])) })
    const row = await screen.findByRole('button', { name: /Camila Rearte/ })
    expect(row.textContent).toContain('Posible duplicada')
    fireEvent.click(row)
    expect(screen.getByRole('note').textContent).toContain('…1111BBBB')
    expect(screen.getByRole('note').textContent).toContain('Entraron 1 de 1')
    // Aprobarla sigue a mano: la persona puede haber comprado para otro día.
    expect(screen.getByRole('button', { name: 'Aprobar y enviar QR' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Rechazar como duplicada' }))
    fireEvent.click(screen.getByRole('button', { name: 'Rechazar compra' }))
    await waitFor(() =>
      expect(rejectOrder).toHaveBeenCalledWith(
        'o-1',
        'Compra duplicada: tu entrada ya está aprobada en la compra TORD-0000AAAA1111BBBB.',
      ),
    )
  })

  // 12/12, pedido del usuario: todo el staff de Seguridad da de alta y de baja.
  it('rechaza una pendiente con motivo y la saca de la lista', async () => {
    const rejectOrder = vi.fn(async () => ({ orderId: 'o-1', status: 'rechazado' }))
    renderSheet({ rejectOrder })
    fireEvent.click(await screen.findByRole('button', { name: /Camila Rearte/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Rechazar' }))
    const confirm = screen.getByRole('button', { name: 'Rechazar compra' })
    expect(confirm.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Motivo (le llega por mail a quien compró)'), {
      target: { value: 'El comprobante es de otro monto' },
    })
    fireEvent.click(confirm)
    await waitFor(() => expect(rejectOrder).toHaveBeenCalledWith('o-1', 'El comprobante es de otro monto'))
    expect(await screen.findByText('Camila Rearte: compra rechazada. Le avisamos por mail.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Camila Rearte/ })).toBeNull()
    // Un rechazo no se deshace desde la puerta: reactivarlo lo acreditaría.
    expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull()
  })

  it('«Volver» cierra el motivo sin rechazar', async () => {
    const rejectOrder = vi.fn()
    renderSheet({ rejectOrder })
    fireEvent.click(await screen.findByRole('button', { name: /Camila Rearte/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Rechazar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }))
    expect(screen.getByRole('button', { name: 'Aprobar y enviar QR' })).toBeTruthy()
    expect(rejectOrder).not.toHaveBeenCalled()
  })

  it('da de baja una aprobada y la puede deshacer', async () => {
    const cancelOrder = vi.fn(async () => ({ orderId: 'o-done', status: 'cancelado' }))
    const reinstateOrder = vi.fn(async () => ({ orderId: 'o-done', status: 'aprobado', mail: 'sent' }))
    const loadQueue = vi.fn(async (_slug, query) => queue(query ? [DONE] : []))
    renderSheet({ loadQueue, cancelOrder, reinstateOrder })
    await screen.findByText('No hay compras esperando aprobación.')
    fireEvent.change(screen.getByLabelText('DNI, nombre, mail o código'), {
      target: { value: 'sofia' },
    })
    fireEvent.click(await screen.findByRole('button', { name: /Sofía Ramírez/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Dar de baja' }))
    fireEvent.change(screen.getByLabelText('Motivo (le llega por mail a quien compró)'), {
      target: { value: 'Vendida dos veces' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Dar de baja las entradas' }))
    await waitFor(() => expect(cancelOrder).toHaveBeenCalledWith('o-done', 'Vendida dos veces'))
    expect(
      await screen.findByText('Sofía Ramírez: dada de baja. Sus QR ya no abren la puerta.'),
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Deshacer' }))
    await waitFor(() => expect(reinstateOrder).toHaveBeenCalledWith('o-done'))
    expect(
      await screen.findByText('Sofía Ramírez: activa de nuevo. El QR le vuelve a llegar por mail.'),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull()
  })

  it('si deshacer falla, lo dice y deja el botón', async () => {
    const cancelOrder = vi.fn(async () => ({ orderId: 'o-done', status: 'cancelado' }))
    const reinstateOrder = vi.fn(async () => {
      throw new Error('No hay cupo para volver a activarla.')
    })
    const loadQueue = vi.fn(async (_slug, query) => queue(query ? [DONE] : []))
    renderSheet({ loadQueue, cancelOrder, reinstateOrder })
    await screen.findByText('No hay compras esperando aprobación.')
    fireEvent.change(screen.getByLabelText('DNI, nombre, mail o código'), {
      target: { value: 'sofia' },
    })
    fireEvent.click(await screen.findByRole('button', { name: /Sofía Ramírez/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Dar de baja' }))
    fireEvent.change(screen.getByLabelText('Motivo (le llega por mail a quien compró)'), {
      target: { value: 'Vendida dos veces' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Dar de baja las entradas' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Deshacer' }))
    expect(
      await screen.findByText('No se pudo deshacer: No hay cupo para volver a activarla.'),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Deshacer' })).toBeTruthy()
  })

  it('buscando, una transferencia vencida se explica sin botón de aprobar ni conteo', async () => {
    const EXPIRED = {
      ...ORDER,
      id: 'o-vencida',
      kind: 'expired',
      channel: 'bank_transfer',
      attendees: [{ name: 'Martina Sosa', dniTail: '•••517', ticketType: 'PG 2 DÍAS' }],
    }
    const loadQueue = vi.fn(async (_slug, query) => queue(query ? [EXPIRED] : []))
    renderSheet({ loadQueue })
    await screen.findByText('No hay compras esperando aprobación.')
    fireEvent.change(screen.getByLabelText('DNI, nombre, mail o código'), {
      target: { value: 'martina@example.com' },
    })
    expect(await screen.findByRole('region', { name: 'Vencidas' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Todas 0' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Martina Sosa/ }))
    expect(screen.getByText(/cargala desde «Entrada» como transferencia con la foto/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Aprobar/ })).toBeNull()
  })

  it('una vencida de efectivo dice que no pagó', async () => {
    const EXPIRED_CASH = {
      ...ORDER,
      id: 'o-vencida-efectivo',
      kind: 'expired',
      channel: 'cash_pitbull',
      attendees: [{ name: 'Martina Sosa', dniTail: '•••517', ticketType: 'PG 2 DÍAS' }],
    }
    renderSheet({ loadQueue: vi.fn(async (_slug, query) => queue(query ? [EXPIRED_CASH] : [])) })
    await screen.findByText('No hay compras esperando aprobación.')
    fireEvent.change(screen.getByLabelText('DNI, nombre, mail o código'), {
      target: { value: 'martina' },
    })
    fireEvent.click(await screen.findByRole('button', { name: /Martina Sosa/ }))
    expect(screen.getByText(/Venció sin pagar/)).toBeTruthy()
  })

  it('corrige el mail de una aprobada y muestra a dónde sale', async () => {
    const changeEmail = vi.fn(async () => ({ emailHint: 'so•••@gmail.com', mail: 'sent' }))
    const loadQueue = vi.fn(async (_slug, query) => queue(query ? [DONE] : []))
    renderSheet({ loadQueue, changeEmail })
    await screen.findByText('No hay compras esperando aprobación.')
    fireEvent.change(screen.getByLabelText('DNI, nombre, mail o código'), {
      target: { value: 'sofia' },
    })
    fireEvent.click(await screen.findByRole('button', { name: /Sofía Ramírez/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Corregir mail' }))
    fireEvent.change(screen.getByLabelText('Mail correcto'), {
      target: { value: 'sofiramirezcardoso@gmail.com' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar y reenviar QR' }))
    await waitFor(() =>
      expect(changeEmail).toHaveBeenCalledWith('o-done', 'sofiramirezcardoso@gmail.com'),
    )
    expect(await screen.findByText('Mail corregido: el QR sale a so•••@gmail.com.')).toBeTruthy()
  })
})

describe('DoorQueueButton', () => {
  function renderButton(props) {
    return render(
      <ThemeProvider>
        <I18nProvider>
          <DoorQueueButton eventSlug="pitbull-classic-2026" variant="top" {...props} />
        </I18nProvider>
      </ThemeProvider>,
    )
  }

  it('sin permiso de venta no aparece ni consulta', () => {
    const loadQueue = vi.fn(async () => queue([]))
    renderButton({ enabled: false, loadQueue })
    expect(screen.queryByRole('button')).toBeNull()
    expect(loadQueue).not.toHaveBeenCalled()
  })

  it('muestra cuántas esperan y abre la hoja', async () => {
    const loadQueue = vi.fn(async () => queue([ORDER, { ...ORDER, id: 'o-2' }]))
    renderButton({ enabled: true, loadQueue })
    // Las dos son fotos de transferencia: el rótulo lo dice (y la cámara lo marca).
    const trigger = await screen.findByRole('button', {
      name: 'Aprobar QRs: 2 esperando · 2 con foto para aprobar',
    })
    expect(trigger.querySelector('.door-queue-trigger__count svg')).not.toBeNull()
    await act(async () => {
      fireEvent.click(trigger)
    })
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })

  it('una foto de más de 10 min sin revisar: ámbar, dice hace cuánto y abre en «Con comprobante»', async () => {
    const old = { ...ORDER, proofUploadedAt: new Date(Date.now() - 75 * 60_000).toISOString() }
    const cash = {
      ...ORDER,
      id: 'o-cash',
      kind: 'cash',
      buyerName: 'Efectivo Pérez',
      proofUploadedAt: null,
    }
    const loadQueue = vi.fn(async () => queue([old, cash]))
    renderButton({ enabled: true, loadQueue })
    const trigger = await screen.findByRole('button', {
      name: 'Aprobar QRs: 2 esperando · hay una foto de transferencia esperando hace 1 h 15 min',
    })
    expect(trigger.className).toContain('door-queue-trigger--stale')
    expect(trigger.textContent).toContain('1 h 15 min')
    await act(async () => {
      fireEvent.click(trigger)
    })
    await screen.findByRole('dialog')
    // Abre filtrada: la foto a revisar, no el efectivo.
    expect(await screen.findByRole('button', { name: /Camila Rearte/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Efectivo Pérez/ })).toBeNull()
  })

  it('sólo efectivo: el número sin cámara ni conteo de fotos', async () => {
    const cash = { ...ORDER, kind: 'cash', proofUploadedAt: null }
    const loadQueue = vi.fn(async () => queue([cash]))
    renderButton({ enabled: true, loadQueue })
    const trigger = await screen.findByRole('button', { name: 'Aprobar QRs: 1 esperando' })
    expect(trigger.querySelector('.door-queue-trigger__count svg')).toBeNull()
  })

  it('una foto reciente no alarma', async () => {
    const loadQueue = vi.fn(async () => queue([ORDER]))
    renderButton({ enabled: true, loadQueue })
    const trigger = await screen.findByRole('button', {
      name: 'Aprobar QRs: 1 esperando · 1 con foto para aprobar',
    })
    expect(trigger.className).not.toContain('door-queue-trigger--stale')
  })

  function returnToTab() {
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
  }

  const waitingFor = (minutes) => ({
    ...ORDER,
    proofUploadedAt: new Date(Date.now() - minutes * 60_000).toISOString(),
  })

  it('una foto que espera 15 min o más suena una vez, no en cada consulta', async () => {
    const remind = vi.fn()
    const loadQueue = vi.fn(async () => queue([waitingFor(20)]))
    renderButton({ enabled: true, loadQueue, remind })
    await waitFor(() => expect(remind).toHaveBeenCalledTimes(1))
    returnToTab()
    await waitFor(() => expect(loadQueue).toHaveBeenCalledTimes(2))
    expect(remind).toHaveBeenCalledTimes(1)
  })

  it('con menos de 15 min no suena (el ámbar de 10 min alcanza)', async () => {
    const remind = vi.fn()
    const loadQueue = vi.fn(async () => queue([waitingFor(12)]))
    renderButton({ enabled: true, loadQueue, remind })
    await screen.findByRole('button', { name: /hace 12 min/ })
    expect(remind).not.toHaveBeenCalled()
  })

  it('mientras el puesto muestra un escaneo no suena', async () => {
    const remind = vi.fn()
    const loadQueue = vi.fn(async () => queue([waitingFor(40)]))
    renderButton({ enabled: true, loadQueue, remind, quiet: true })
    await waitFor(() => expect(loadQueue).toHaveBeenCalled())
    await screen.findByRole('button', { name: /hace 40 min/ })
    expect(remind).not.toHaveBeenCalled()
  })

  it('al volver a la pestaña consulta en el momento, sin esperar los 30 s', async () => {
    const loadQueue = vi.fn(async () => queue([]))
    renderButton({ enabled: true, loadQueue })
    await waitFor(() => expect(loadQueue).toHaveBeenCalledTimes(1))
    returnToTab()
    await waitFor(() => expect(loadQueue).toHaveBeenCalledTimes(2))
  })

  it('avisa cuando llega una foto de transferencia que el puesto no había visto', async () => {
    const fresh = { ...ORDER, id: 'o-new', buyerName: 'Nueva Gómez' }
    const cash = { ...ORDER, id: 'o-cash', kind: 'cash', proofUploadedAt: null }
    const loadQueue = vi
      .fn()
      .mockResolvedValueOnce(queue([ORDER]))
      .mockResolvedValueOnce(queue([ORDER, cash]))
      .mockResolvedValue(queue([ORDER, cash, fresh]))
    renderButton({ enabled: true, loadQueue })
    // Lo que ya estaba al abrir el puesto no es nuevo.
    const trigger = await screen.findByRole('button', {
      name: 'Aprobar QRs: 1 esperando · 1 con foto para aprobar',
    })
    expect(trigger.className).not.toContain('door-queue-trigger--fresh')
    expect(screen.getByRole('status').textContent).toBe('')

    // Un efectivo nuevo no avisa: lo trae la persona, ya está en la puerta.
    returnToTab()
    await screen.findByRole('button', { name: 'Aprobar QRs: 2 esperando · 1 con foto para aprobar' })
    expect(screen.getByRole('status').textContent).toBe('')

    returnToTab()
    const updated = await screen.findByRole('button', {
      name: 'Aprobar QRs: 3 esperando · llegó una foto de transferencia',
    })
    expect(updated.className).toContain('door-queue-trigger--fresh')
    expect(updated.textContent).toContain('Nueva')
    expect(screen.getByRole('status').textContent).toBe(
      'Llegó una foto de transferencia para aprobar.',
    )

    // Abrir la fila lo da por visto.
    await act(async () => {
      fireEvent.click(updated)
    })
    await screen.findByRole('dialog')
    expect(screen.getByRole('status').textContent).toBe('')
  })
})

describe('DoorQueueSheet abierta para una persona', () => {
  it('busca lo que le pasan y despliega la única compra a resolver', async () => {
    const cash = { ...ORDER, kind: 'cash', proofUploadedAt: null }
    const { loadQueue } = renderSheet({
      initialQuery: '30111222',
      loadQueue: vi.fn(async () => queue([cash])),
    })
    expect(await screen.findByRole('button', { name: /cobré/i })).toBeTruthy()
    expect(loadQueue).toHaveBeenCalledWith('pitbull-classic-2026', '30111222', expect.anything())
    expect(screen.getByLabelText('DNI, nombre, mail o código').value).toBe('30111222')
  })

  it('con dos compras no elige por el guardia', async () => {
    const cash = { ...ORDER, kind: 'cash', proofUploadedAt: null }
    renderSheet({
      initialQuery: 'Camila',
      loadQueue: vi.fn(async () => queue([cash, { ...cash, id: 'o-2' }])),
    })
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: /Camila Rearte/ })).toHaveLength(2),
    )
    expect(screen.queryByRole('button', { name: /cobré/i })).toBeNull()
  })
})

describe('DoorQueueSheet · Todas las entradas', () => {
  const SOLD = {
    id: 'o-9',
    kind: 'approved',
    status: 'aprobado',
    reference: 'TORD-4c39dc76ce3ed136',
    buyerName: 'Magali Villalba',
    amount: 15000,
    currency: 'ARS',
    createdAt: new Date().toISOString(),
    emailHint: 'magali@example.com',
    mailIssue: { status: 'bounced', at: new Date().toISOString() },
    reinstatable: false,
    attendees: [
      {
        name: 'Magali Villalba',
        dniTail: '•••763',
        ticketType: 'PÚBLICO GENERAL',
        gateCode: '8X3-JW2',
        entered: false,
      },
    ],
  }
  const CANCELLED = {
    id: 'o-10',
    kind: 'closed',
    status: 'cancelado',
    reference: 'TORD-aa',
    buyerName: 'Lucas Maique',
    createdAt: new Date(Date.now() - 60_000).toISOString(),
    reinstatable: true,
    attendees: [{ name: 'Lucas Maique', dniTail: '•••111', ticketType: 'ENTRENADOR', entered: true }],
  }
  const SUMMARY = { approved: 1, tickets: 1, entered: 1, pending: 0, closed: 1, mailIssues: 1 }

  function loadAll() {
    return vi.fn(async (_slug, _query, { view } = {}) =>
      view === 'all'
        ? { orders: [SOLD, CANCELLED], dniStatus: null, summary: SUMMARY }
        : queue([ORDER]),
    )
  }

  it('pide la vista completa y muestra el resumen del evento', async () => {
    const loadQueue = loadAll()
    renderSheet({ loadQueue })
    await screen.findByRole('button', { name: /Camila Rearte/ })
    fireEvent.click(screen.getByRole('button', { name: 'Todas las entradas' }))
    await screen.findByRole('button', { name: /Magali Villalba/ })
    expect(loadQueue).toHaveBeenLastCalledWith(
      'pitbull-classic-2026',
      '',
      expect.objectContaining({ view: 'all' }),
    )
    const summary = screen.getByLabelText('Resumen del evento')
    expect(within(summary).getByText('Ya entraron').nextSibling.textContent).toBe('1')
    expect(screen.queryByRole('button', { name: /Camila Rearte/ })).toBeNull()
  })

  it('avisa que el mail rebotó y deja ver el código de puerta para dictarlo', async () => {
    const resendOrder = vi.fn(async () => ({ mail: 'sent', emailHint: 'magali@example.com' }))
    renderSheet({ loadQueue: loadAll(), resendOrder, initialView: 'all' })
    fireEvent.click(await screen.findByRole('button', { name: /Magali Villalba/ }))
    expect(screen.getByRole('note').textContent).toContain('rebotó')
    expect(screen.getByRole('button', { name: 'Copiar el código de puerta 8X3-JW2' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Reenviar igual' }))
    await waitFor(() => expect(resendOrder).toHaveBeenCalledWith('o-9'))
  })

  it('en «Todas» cambia el título, un solo estado por fila y el código se copia', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    renderSheet({ loadQueue: loadAll(), initialView: 'all' })
    const row = await screen.findByRole('button', { name: /Magali Villalba/ })
    expect(screen.getByRole('heading', { name: 'Entradas del evento' })).toBeTruthy()
    // El link para la fila es para aprobar: acá no va.
    expect(screen.queryByRole('button', { name: 'Copiar link para la fila' })).toBeNull()
    // El mail rebotado reemplaza al "Aprobada" y el monto baja al detalle.
    expect(row.textContent).toContain('Mail rebotó')
    expect(row.textContent).not.toContain('Aprobada')
    expect(row.textContent).not.toMatch(/15\.000/)
    fireEvent.click(row)
    expect(screen.getByText(/Total de la compra:.*15\.000/)).toBeTruthy()
    // Una sola persona: el nombre no se repite en el detalle.
    expect(screen.getAllByText(/Magali Villalba/)).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Copiar el código de puerta 8X3-JW2' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('8X3-JW2'))
    expect(await screen.findByText('Copiado')).toBeTruthy()
  })

  it('filtra por mail rebotado y vuelve a activar una baja', async () => {
    const reinstateOrder = vi.fn(async () => ({ status: 'aprobado' }))
    renderSheet({ loadQueue: loadAll(), reinstateOrder, initialView: 'all' })
    await screen.findByRole('button', { name: /Magali Villalba/ })
    fireEvent.click(screen.getByRole('button', { name: /Mail rebotado/ }))
    expect(screen.queryByRole('button', { name: /Lucas Maique/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Bajas y vencidas/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Lucas Maique/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Volver a activar' }))
    await waitFor(() => expect(reinstateOrder).toHaveBeenCalledWith('o-10'))
    expect(await screen.findByText(/Lucas Maique: activa de nuevo/)).toBeTruthy()
  })
})

describe('DoorQueueSheet · mail mal tipeado', () => {
  it('rebotó por un dominio mal escrito: corrige y reenvía con un toque', async () => {
    const order = {
      id: 'o-typo',
      kind: 'approved',
      status: 'aprobado',
      reference: 'TORD-typo',
      buyerName: 'Noelia Lopez',
      createdAt: new Date().toISOString(),
      emailHint: 'erazokarend@gamil.com',
      mailIssue: { status: 'suppressed', at: new Date().toISOString() },
      attendees: [{ name: 'Noelia Lopez', dniTail: '•••001', gateCode: 'XYN-VPS', entered: false }],
    }
    const changeEmail = vi.fn(async (_id, email) => ({ emailHint: email, mail: 'sent' }))
    renderSheet({
      initialView: 'all',
      changeEmail,
      loadQueue: vi.fn(async () => ({ orders: [order], dniStatus: null, summary: null })),
    })
    fireEvent.click(await screen.findByRole('button', { name: /Noelia Lopez/ }))
    fireEvent.click(
      screen.getByRole('button', { name: 'Corregir a erazokarend@gmail.com y reenviar' }),
    )
    await waitFor(() => expect(changeEmail).toHaveBeenCalledWith('o-typo', 'erazokarend@gmail.com'))
    await waitFor(() => expect(screen.queryByRole('note')).toBeNull())
  })

  it('el puesto, con el mail enmascarado, no ofrece la corrección automática', async () => {
    const order = {
      id: 'o-masked',
      kind: 'approved',
      status: 'aprobado',
      reference: 'TORD-m',
      buyerName: 'Noelia Lopez',
      createdAt: new Date().toISOString(),
      emailHint: 'er•••@gamil.com',
      mailIssue: { status: 'bounced', at: new Date().toISOString() },
      attendees: [{ name: 'Noelia Lopez', dniTail: '•••001', entered: false }],
    }
    renderSheet({
      initialView: 'all',
      loadQueue: vi.fn(async () => ({ orders: [order], dniStatus: null, summary: null })),
    })
    fireEvent.click(await screen.findByRole('button', { name: /Noelia Lopez/ }))
    expect(screen.queryByRole('button', { name: /Corregir a/ })).toBeNull()
  })
})

describe('Aprobar QRs: compras que ya tienen entrada (13/12)', () => {
  const COVERED = {
    ...ORDER,
    id: 'o-dup',
    kind: 'cash',
    buyerName: 'Persona Duplicada',
    proofUploadedAt: null,
    createdAt: new Date().toISOString(),
    alreadyCovered: true,
    coveredBy: '…PAGA99',
    attendees: [{ name: 'Persona Duplicada', dniTail: '•••999', ticketType: 'GENERAL' }],
  }

  it('marca «Ya tiene entrada», no muestra el monto a cobrar y no deja aprobar', async () => {
    const { enableOrder } = renderSheet({ loadQueue: vi.fn(async () => queue([COVERED])) })
    const row = await screen.findByRole('button', { name: /Persona Duplicada/ })
    expect(row.textContent).toContain('Ya tiene entrada')
    expect(row.textContent).not.toMatch(/20\.000/)
    fireEvent.click(row)
    const note = screen.getByRole('note')
    expect(note.textContent).toContain('ya tiene su entrada pagada en la compra …PAGA99')
    const approve = screen.getByRole('button', { name: /Cobré/ })
    expect(approve.disabled).toBe(true)
    expect(approve.getAttribute('aria-describedby')).toBe(note.id)
    fireEvent.click(approve)
    expect(enableOrder).not.toHaveBeenCalled()
  })
})

describe('Aprobar QRs: mail rebotado → compartir (13/12)', () => {
  const BOUNCED = {
    ...ORDER,
    id: 'o-mail',
    kind: 'approved',
    status: 'aprobado',
    buyerName: 'Rebote Prueba',
    emailHint: 're•••@example.com',
    mailIssue: { status: 'bounced', at: new Date().toISOString() },
    attendees: [{ name: 'Rebote Prueba', dniTail: '•••444', ticketType: 'GENERAL' }],
  }

  it('«Compartir entrada» queda como acción principal y antes que reenviar', async () => {
    renderSheet({
      loadQueue: vi.fn(async (_slug, _query, { view } = {}) =>
        view === 'all' ? { orders: [BOUNCED], dniStatus: null, summary: null } : queue([]),
      ),
      initialView: 'all',
    })
    const row = await screen.findByRole('button', { name: /Rebote Prueba/ })
    expect(row.textContent).toContain('Mail rebotó')
    fireEvent.click(row)
    expect(screen.getByRole('note').textContent).toContain('WhatsApp')
    const share = screen.getByRole('button', { name: 'Compartir entrada' })
    const resend = screen.getByRole('button', { name: 'Reenviar igual' })
    expect(share.className).not.toContain('btn--secondary')
    expect(resend.className).toContain('btn--secondary')
    expect(share.compareDocumentPosition(resend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('DoorQueueButton · foto nueva suena una vez (13/12)', () => {
  function renderButton(props) {
    return render(
      <ThemeProvider>
        <I18nProvider>
          <DoorQueueButton eventSlug="pitbull-classic-2026" variant="top" enabled {...props} />
        </I18nProvider>
      </ThemeProvider>,
    )
  }

  function returnToTab() {
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
  }

  const fresh = { ...ORDER, id: 'o-new', buyerName: 'Nueva Prueba' }

  it('suena y vibra una vez cuando llega una foto, no en cada consulta ni por lo que ya estaba', async () => {
    const announce = vi.fn()
    const remind = vi.fn()
    const loadQueue = vi
      .fn()
      .mockResolvedValueOnce(queue([ORDER]))
      .mockResolvedValue(queue([ORDER, fresh]))
    renderButton({ loadQueue, announce, remind })
    await screen.findByRole('button', { name: 'Aprobar QRs: 1 esperando · 1 con foto para aprobar' })
    expect(announce).not.toHaveBeenCalled()
    returnToTab()
    await screen.findByRole('button', { name: /2 esperando/ })
    await waitFor(() => expect(announce).toHaveBeenCalledTimes(1))
    returnToTab()
    await waitFor(() => expect(loadQueue).toHaveBeenCalledTimes(3))
    expect(announce).toHaveBeenCalledTimes(1)
    expect(remind).not.toHaveBeenCalled()
  })

  it('si la compra nueva ya tiene entrada, no suena', async () => {
    const announce = vi.fn()
    const covered = { ...fresh, id: 'o-dup', alreadyCovered: true }
    const loadQueue = vi
      .fn()
      .mockResolvedValueOnce(queue([ORDER]))
      .mockResolvedValue(queue([ORDER, covered]))
    renderButton({ loadQueue, announce })
    await screen.findByRole('button', { name: 'Aprobar QRs: 1 esperando · 1 con foto para aprobar' })
    returnToTab()
    await screen.findByRole('button', { name: /2 esperando/ })
    expect(announce).not.toHaveBeenCalled()
  })

  it('mientras el puesto muestra un escaneo no suena', async () => {
    const announce = vi.fn()
    const loadQueue = vi
      .fn()
      .mockResolvedValueOnce(queue([ORDER]))
      .mockResolvedValue(queue([ORDER, fresh]))
    renderButton({ loadQueue, announce, quiet: true })
    await screen.findByRole('button', { name: 'Aprobar QRs: 1 esperando · 1 con foto para aprobar' })
    returnToTab()
    await screen.findByRole('button', { name: /2 esperando/ })
    expect(announce).not.toHaveBeenCalled()
  })
})
