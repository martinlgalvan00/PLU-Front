// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import NoticeCenter from '../src/components/layout/NoticeCenter.jsx'
import { useMembershipShirtNotice } from '../src/hooks/useMembershipShirtNotice.js'
import es from '../src/i18n/locales/es.js'
import { translate } from '../src/i18n/translate.js'
import { apiGet, apiPut } from '../src/lib/api.js'
import { resetMemoryCaches } from '../src/lib/memoryCaches.js'
import { accountTabFromSectionParam, ACCOUNT_MEMBERSHIP_TAB } from '../src/lib/navigation.js'
import {
  fetchMyMembershipShirts,
  saveMyMembershipShirt,
} from '../src/services/membershipShirtService.js'

vi.mock('../src/lib/api.js', async (original) => ({
  ...(await original()),
  apiGet: vi.fn(),
  apiPut: vi.fn(),
}))

const t = (key, vars) => translate(es, key, vars)
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
const membership = (athleteId, overrides = {}) => ({
  id: `mem-${athleteId}`,
  athleteId,
  status: 'activa',
  startDate: day(-10),
  expirationDate: day(300),
  ...overrides,
})
const SESSION = { role: 'athlete_plu', athleteId: 'a1' }
const MEMBERSHIPS = [membership('a1')]
const shirt = (season, size = null) => ({ season, size, scheduled: false, deliveredAt: null })
const answer = (...shirts) => apiGet.mockResolvedValue({ available: true, shirts })
const renderNotice = (props) =>
  renderHook((next) => useMembershipShirtNotice(next), {
    initialProps: { session: SESSION, memberships: MEMBERSHIPS, ...props },
  })

beforeEach(() => {
  resetMemoryCaches()
  apiGet.mockReset()
  apiPut.mockReset()
})
afterEach(cleanup)

describe('aviso de talle de remera', () => {
  it('avisa las temporadas sin talle y se va al elegir', async () => {
    answer(shirt('2026', 'M'), shirt('2027'))
    const { result } = renderNotice()
    await waitFor(() => expect(result.current).toEqual(['2027']))

    apiPut.mockResolvedValue({ shirt: shirt('2027', 'L') })
    await act(() => saveMyMembershipShirt({ season: '2027', size: 'L' }))
    expect(result.current).toEqual([])
  })

  it('no se va si el talle no se pudo guardar', async () => {
    answer(shirt('2027'))
    const { result } = renderNotice()
    await waitFor(() => expect(result.current).toEqual(['2027']))
    apiPut.mockRejectedValue(new Error('sin red'))
    await act(() => saveMyMembershipShirt({ season: '2027', size: 'L' }).catch(() => {}))
    expect(result.current).toEqual(['2027'])
  })

  it('se actualiza si la ficha relee y el talle ya lo cargó el staff', async () => {
    answer(shirt('2027'))
    const { result } = renderNotice()
    await waitFor(() => expect(result.current).toEqual(['2027']))
    answer(shirt('2027', 'S'))
    await act(() => fetchMyMembershipShirts('a1:otra', { force: true }))
    expect(result.current).toEqual([])
  })

  it.each([
    ['sin sesión', { session: null }],
    ['con sesión de staff', { session: { role: 'admin_maximal', athleteId: 'a1' } }],
    ['en modo demo', { enabled: false }],
    ['si la afiliación es de otra persona', { memberships: [membership('a2')] }],
    ['con la afiliación vencida', { memberships: [membership('a1', { expirationDate: day(-5) })] }],
  ])('no consulta ni avisa %s', async (_name, props) => {
    const { result } = renderNotice(props)
    await act(async () => {})
    expect(result.current).toEqual([])
    expect(apiGet).not.toHaveBeenCalled()
  })

  it('no avisa si la función no está habilitada o falla la carga', async () => {
    apiGet.mockResolvedValue({ available: false, shirts: [] })
    const off = renderNotice()
    await act(async () => {})
    expect(off.result.current).toEqual([])
    off.unmount()
    resetMemoryCaches()
    apiGet.mockRejectedValue(new Error('sin red'))
    const failed = renderNotice()
    await act(async () => {})
    expect(failed.result.current).toEqual([])
  })

  it('al cerrar sesión el aviso no queda para la próxima cuenta', async () => {
    answer(shirt('2027'))
    const { result, rerender } = renderNotice()
    await waitFor(() => expect(result.current).toEqual(['2027']))
    rerender({ session: null, memberships: [] })
    expect(result.current).toEqual([])
  })

  it('la campana lleva a Afiliación', () => {
    const onNavigate = vi.fn()
    render(<NoticeCenter shirtSeasons={['2027']} onNavigate={onNavigate} t={t} titleId="titulo" />)
    expect(screen.getByRole('heading', { name: 'Elegí el talle de tu remera' }).id).toBe('titulo')
    expect(screen.getByText('Tu afiliación 2027 incluye una remera sin cargo.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Elegir talle' }))
    expect(onNavigate).toHaveBeenCalledWith('profile', { tab: ACCOUNT_MEMBERSHIP_TAB })
  })

  it('el enlace del mail abre Afiliación', () => {
    expect(accountTabFromSectionParam('?section=remera')).toBe(ACCOUNT_MEMBERSHIP_TAB)
  })
})
