import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { resetMemoryCaches } from '../src/lib/memoryCaches.js'
import MembershipShirtSection from '../src/pages/profile/MembershipShirtSection.jsx'
import MembershipShirtsPanel from '../src/components/admin/MembershipShirtsPanel.jsx'
import AdminActionToasts from '../src/components/admin/AdminActionToasts.jsx'

beforeAll(() => {
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
})

afterEach(() => {
  cleanup()
  resetMemoryCaches()
  vi.unstubAllGlobals()
})

function stubApi(handler) {
  const fetchMock = vi.fn(async (url, init = {}) => {
    const [status, body] = handler(String(url), init.body ? JSON.parse(init.body) : null)
    return new Response(JSON.stringify(body), { status })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const mount = (node) =>
  render(
    <I18nProvider>
      {node}
      <AdminActionToasts />
    </I18nProvider>,
  )
const SHIRT = { season: '2027', scheduled: false, size: null, deliveredAt: null }
const ROSTER = {
  available: true,
  season: '2027',
  seasons: ['2027'],
  rows: [
    {
      athleteId: 'a1',
      fullName: 'Ana Torres',
      documentId: '30111222',
      eligible: true,
      shirtId: 's1',
      size: 'M',
      deliveredAt: null,
    },
  ],
}

describe('remera en Mi cuenta', () => {
  it('guarda el talle elegido y permite cambiarlo', async () => {
    const api = stubApi((_url, body) =>
      body ? [200, { shirt: { ...SHIRT, ...body } }] : [200, { available: true, shirts: [SHIRT] }],
    )
    mount(<MembershipShirtSection cacheKey="k" />)
    fireEvent.click(await screen.findByRole('radio', { name: '3XL' }))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar talle' }))
    expect(await screen.findByText('Talle 3XL guardado')).toBeTruthy()
    expect(JSON.parse(api.mock.calls[1][1].body)).toEqual({ season: '2027', size: '3XL' })
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar talle' }))
    expect(screen.getByRole('radio', { name: '3XL' }).checked).toBe(true)
  })

  it('si la entregaron mientras editaba, muestra el motivo y relee', async () => {
    let delivered = false
    stubApi((_url, body) => {
      if (body) {
        delivered = true
        return [409, { error: 'Ya se entregó.', code: 'MEMBERSHIP_SHIRT_DELIVERED' }]
      }
      const shirt = delivered ? { ...SHIRT, size: 'S', deliveredAt: '2027-02-01T15:00:00Z' } : SHIRT
      return [200, { available: true, shirts: [shirt] }]
    })
    mount(<MembershipShirtSection cacheKey="k" />)
    fireEvent.click(await screen.findByRole('radio', { name: 'M' }))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar talle' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/ya se entregó/)
    expect(await screen.findByText(/Talle S · Entregada/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Cambiar talle' })).toBeNull()
  })

  it('conserva el motivo si la afiliación se dio de baja mientras elegía', async () => {
    let cancelled = false
    stubApi((_url, body) => {
      if (body) {
        cancelled = true
        return [409, { error: 'x', code: 'MEMBERSHIP_SHIRT_NOT_ELIGIBLE' }]
      }
      return [200, { available: true, shirts: cancelled ? [] : [SHIRT] }]
    })
    mount(<MembershipShirtSection cacheKey="k" />)
    fireEvent.click(await screen.findByRole('radio', { name: 'M' }))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar talle' }))
    await waitFor(() => expect(screen.queryByRole('radio', { name: 'M' })).toBeNull())
    expect(screen.getByRole('alert').textContent).toMatch(/ya no está activa/)
  })

  it.each([
    [
      'se corta la red',
      () => {
        throw new TypeError('Failed to fetch')
      },
    ],
    ['vence la espera del servidor', () => [504, { error: 'x', requestId: 'r1' }]],
  ])('si %s al guardar, relee y muestra lo que quedó', async (_case, lose) => {
    let saved = null
    stubApi((_url, body) => {
      if (body) {
        saved = body.size
        return lose()
      }
      return [200, { available: true, shirts: [{ ...SHIRT, size: saved }] }]
    })
    mount(<MembershipShirtSection cacheKey="k" />)
    fireEvent.click(await screen.findByRole('radio', { name: 'L' }))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar talle' }))
    expect(await screen.findByText('Talle L guardado')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('permite reintentar si falla la carga', async () => {
    let fail = true
    stubApi(() => (fail ? [400, { error: 'x' }] : [200, { available: true, shirts: [SHIRT] }]))
    mount(<MembershipShirtSection cacheKey="k" />)
    const retry = await screen.findByRole('button', { name: 'Reintentar' })
    fail = false
    fireEvent.click(retry)
    expect(await screen.findByRole('radio', { name: 'M' })).toBeTruthy()
  })

  it('no muestra nada si la función no está habilitada', async () => {
    const api = stubApi(() => [200, { available: false, shirts: [] }])
    const { container } = mount(<MembershipShirtSection cacheKey="k" />)
    await waitFor(() => expect(api).toHaveBeenCalled())
    expect(container.querySelector('.membership-shirts')).toBeNull()
  })
})

describe('remeras en el panel', () => {
  it('marca la entrega enviando el talle a la vista', async () => {
    const api = stubApi((_url, body) =>
      body
        ? [
            200,
            { shirt: { id: 's1', season: '2027', size: 'M', deliveredAt: '2027-02-01T15:00:00Z' } },
          ]
        : [200, ROSTER],
    )
    mount(<MembershipShirtsPanel canManage onBack={() => {}} />)
    const [deliver] = await screen.findAllByRole('button', {
      name: 'Entregar la remera a Ana Torres',
    })
    fireEvent.click(deliver)
    expect(await screen.findByText('Remera M entregada a Ana Torres.')).toBeTruthy()
    expect(JSON.parse(api.mock.calls[1][1].body)).toEqual({ delivered: true, size: 'M' })
    expect(screen.queryByRole('button', { name: 'Exportar Excel' })).toBeNull()
    // Un segundo toque inmediato no deshace la entrega.
    fireEvent.click(screen.getAllByRole('button', { name: 'Deshacer la entrega a Ana Torres' })[0])
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('elegir un talle no lo guarda hasta confirmar', async () => {
    const api = stubApi((_url, body) =>
      body
        ? [200, { shirt: { id: 's1', season: '2027', size: body.size, deliveredAt: null } }]
        : [200, ROSTER],
    )
    mount(<MembershipShirtsPanel canManage onBack={() => {}} />)
    const [select] = await screen.findAllByRole('combobox', { name: 'Talle de Ana Torres' })
    fireEvent.change(select, { target: { value: 'L' } })
    fireEvent.change(select, { target: { value: 'XL' } })
    expect(api).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getAllByRole('button', { name: 'Guardar talle XL para Ana Torres' })[0])
    expect(await screen.findByText('Talle XL guardado para Ana Torres.')).toBeTruthy()
    expect(JSON.parse(api.mock.calls[1][1].body)).toEqual({ season: '2027', size: 'XL' })
  })

  it('si el talle cambió en el medio avisa y relee', async () => {
    const api = stubApi((_url, body) =>
      body ? [409, { error: 'x', code: 'MEMBERSHIP_SHIRT_SIZE_CHANGED' }] : [200, ROSTER],
    )
    mount(<MembershipShirtsPanel canManage onBack={() => {}} />)
    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Entregar la remera a Ana Torres' }))[0],
    )
    expect(await screen.findByText(/El talle cambió recién/)).toBeTruthy()
    await waitFor(() => expect(api).toHaveBeenCalledTimes(3))
  })

  it('si se pierde la respuesta de una entrega, relee el padrón', async () => {
    let deliveredAt = null
    stubApi((_url, body) => {
      if (body) {
        deliveredAt = '2027-02-01T15:00:00Z'
        throw new TypeError('Failed to fetch')
      }
      return [200, { ...ROSTER, rows: [{ ...ROSTER.rows[0], deliveredAt }] }]
    })
    mount(<MembershipShirtsPanel canManage onBack={() => {}} />)
    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Entregar la remera a Ana Torres' }))[0],
    )
    expect(
      (await screen.findAllByRole('button', { name: 'Deshacer la entrega a Ana Torres' })).length,
    ).toBeGreaterThan(0)
  })

  it('en todas las temporadas cada acción va a la fila correcta', async () => {
    const base = ROSTER.rows[0]
    const both = {
      ...ROSTER,
      season: null,
      allSeasons: true,
      seasons: ['2027', '2026'],
      rows: [
        { ...base, season: '2027' },
        { ...base, season: '2026', shirtId: 's0', size: 'M' },
      ],
    }
    const api = stubApi((url, body) => {
      if (body) {
        return [
          200,
          { shirt: { id: 's0', season: body.season, size: body.size, deliveredAt: null } },
        ]
      }
      return [200, url.includes('scope=all') ? both : { ...ROSTER, seasons: both.seasons }]
    })
    mount(<MembershipShirtsPanel canManage onBack={() => {}} />)
    fireEvent.change(await screen.findByRole('combobox', { name: 'Temporada' }), {
      target: { value: 'all' },
    })
    const [select] = await screen.findAllByRole('combobox', { name: 'Talle de Ana Torres (2026)' })
    expect(
      screen.getByRole('button', { name: 'Talle M. Pedidas: 2. Por entregar: 2' }),
    ).toBeTruthy()
    fireEvent.change(select, { target: { value: 'L' } })
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Guardar talle L para Ana Torres (2026)' })[0],
    )
    expect(await screen.findByText('Talle L guardado para Ana Torres (2026).')).toBeTruthy()
    expect(JSON.parse(api.mock.calls.at(-1)[1].body)).toEqual({ season: '2026', size: 'L' })
    expect(screen.getAllByRole('combobox', { name: 'Talle de Ana Torres (2027)' })[0].value).toBe(
      'M',
    )
  })

  it('una búsqueda sin resultados se amplía a todas las temporadas', async () => {
    const seasons = ['2027', '2026']
    stubApi((url) => [
      200,
      url.includes('scope=all')
        ? {
            ...ROSTER,
            season: null,
            allSeasons: true,
            seasons,
            rows: [{ ...ROSTER.rows[0], athleteId: 'a2', fullName: 'Beto Luna', season: '2026' }],
          }
        : { ...ROSTER, seasons },
    ])
    const { container } = mount(<MembershipShirtsPanel canManage onBack={() => {}} />)
    await screen.findAllByText('Ana Torres')
    fireEvent.change(container.querySelector('input'), { target: { value: 'beto' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Buscar en todas las temporadas' }))
    expect((await screen.findAllByText('Beto Luna')).length).toBeGreaterThan(0)
    expect(container.querySelector('input').value).toBe('beto')
  })

  it('una respuesta inesperada se muestra como error de carga', async () => {
    stubApi(() => [200, {}])
    mount(<MembershipShirtsPanel canManage onBack={() => {}} />)
    expect((await screen.findAllByText('No se pudieron cargar las remeras.')).length).toBe(1)
  })

  describe('avisos por mail', () => {
    const reminder = { season: '2027', sent: 0, lastSentAt: null, undeliverable: false }
    const pending = (athleteId, fullName) => ({
      ...ROSTER.rows[0],
      athleteId,
      fullName,
      shirtId: null,
      size: null,
    })
    const WITH_REMINDERS = {
      ...ROSTER,
      rows: [pending('a1', 'Ana Torres'), pending('a2', 'Beto Luna'), pending('a3', 'Caro Paz')],
      reminders: {
        available: true,
        automatic: false,
        rows: [
          { ...reminder, athleteId: 'a1', canSend: true },
          { ...reminder, athleteId: 'a2', canSend: true },
          { ...reminder, athleteId: 'a3', canSend: false, undeliverable: true },
        ],
      },
    }
    const posts = (api) => api.mock.calls.filter(([, init]) => init?.method === 'POST')

    it('pide confirmación y manda por tandas hasta terminar', async () => {
      const batches = [
        { sent: 1, remaining: 1 },
        { sent: 1, remaining: 0 },
      ]
      const api = stubApi((_url, body) => [200, body ? batches.shift() : WITH_REMINDERS])
      mount(<MembershipShirtsPanel canManage onBack={() => {}} />)
      expect(await screen.findByText('Sin talle elegido: 3')).toBeTruthy()
      expect(screen.getByText('Sin mail válido: 1')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Avisar por mail' }))
      expect(screen.getByText(/Mails: 2\./)).toBeTruthy()
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancelar' }))
      expect(posts(api)).toHaveLength(0)
      fireEvent.click(screen.getByRole('button', { name: 'Enviar mails' }))
      expect(await screen.findByText('Avisos enviados: 2.')).toBeTruthy()
      expect(posts(api)).toHaveLength(2)
      expect(JSON.parse(posts(api)[0][1].body)).toEqual({ season: '2027' })
    })

    it('corta si una tanda no logra enviar ninguno y dice cuántos faltaron', async () => {
      const api = stubApi((_url, body) => [200, body ? { sent: 0, remaining: 2 } : WITH_REMINDERS])
      mount(<MembershipShirtsPanel canManage onBack={() => {}} />)
      fireEvent.click(await screen.findByRole('button', { name: 'Avisar por mail' }))
      fireEvent.click(screen.getByRole('button', { name: 'Enviar mails' }))
      expect(await screen.findByText(/No salieron: 2\./)).toBeTruthy()
      expect(posts(api)).toHaveLength(1)
    })

    it('avisa a una sola persona y no ofrece hacerlo sin mail válido', async () => {
      const api = stubApi((_url, body) => [200, body ? { sent: 1, remaining: 0 } : WITH_REMINDERS])
      mount(<MembershipShirtsPanel canManage onBack={() => {}} />)
      const [remind] = await screen.findAllByRole('button', {
        name: 'Avisar por mail a Beto Luna',
      })
      expect(screen.queryByRole('button', { name: 'Avisar por mail a Caro Paz' })).toBeNull()
      fireEvent.click(remind)
      expect(await screen.findByText('Aviso enviado a Beto Luna.')).toBeTruthy()
      expect(JSON.parse(posts(api)[0][1].body)).toEqual({ season: '2027', athleteId: 'a2' })
    })

    it('en solo lectura muestra el estado sin permitir enviar', async () => {
      stubApi(() => [200, WITH_REMINDERS])
      mount(<MembershipShirtsPanel onBack={() => {}} />)
      expect(await screen.findByText('Sin talle elegido: 3')).toBeTruthy()
      expect(screen.queryByRole('button', { name: /Avisar por mail/ })).toBeNull()
    })
  })

  it('en solo lectura no ofrece acciones', async () => {
    stubApi(() => [200, ROSTER])
    mount(<MembershipShirtsPanel onBack={() => {}} />)
    await screen.findAllByText('Ana Torres')
    expect(screen.queryByRole('combobox', { name: 'Talle de Ana Torres' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Entregar la remera/ })).toBeNull()
  })
})
