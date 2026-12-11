import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AdminEventOrganizersSection from '../src/components/admin/AdminEventOrganizersSection.jsx'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

const EVENT_ID = 'evt-1'

const USERS = [
  {
    id: 'u-olga',
    name: 'Olga Organizadora',
    email: 'olga@plu.test',
    roleKey: 'organizador_evento',
    eventScoped: true,
    eventAccess: [{ eventId: EVENT_ID, eventSlug: 'pitbull-classic-2026' }],
  },
  {
    id: 'u-omar',
    name: 'Omar Otro',
    email: 'omar@plu.test',
    roleKey: 'organizador_evento',
    eventScoped: true,
    eventAccess: [{ eventId: 'evt-other', eventSlug: 'otro-2026' }],
  },
]

afterEach(() => cleanup())

function renderSection(overrides = {}) {
  const props = {
    canManage: true,
    eventId: EVENT_ID,
    eventTitle: 'Pitbull Classic',
    onCreateOrganizer: vi.fn(async () => ({})),
    onSetEventAccess: vi.fn(async () => ({})),
    users: USERS,
    ...overrides,
  }
  render(
    <I18nProvider>
      <AdminEventOrganizersSection {...props} />
    </I18nProvider>,
  )
  return props
}

describe('organizadores del evento', () => {
  it('lista quién ya está autorizado en este meet', () => {
    renderSection()
    const list = screen.getByRole('list')
    expect(within(list).getByText(/olga organizadora/i)).toBeTruthy()
    expect(within(list).queryByText(/omar otro/i)).toBeNull()
    // Omar aparece en el selector de “sumar existente”, no en la lista autorizada.
    expect(screen.getByRole('option', { name: /omar otro/i })).toBeTruthy()
  })

  it('invita un organizador con este evento preasignado', async () => {
    const props = renderSection()
    fireEvent.change(screen.getByLabelText(/^nombre$/i), { target: { value: 'Nueva Org' } })
    fireEvent.change(screen.getByLabelText(/^email$/i), {
      target: { value: 'nueva@plu.test' },
    })
    fireEvent.click(screen.getByRole('button', { name: /invitar a este evento/i }))
    await waitFor(() => {
      expect(props.onCreateOrganizer).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Nueva Org',
          email: 'nueva@plu.test',
          role: 'organizador_evento',
          eventIds: [EVENT_ID],
        }),
      )
    })
  })

  it('suma un organizador existente a este evento', async () => {
    const props = renderSection()
    fireEvent.change(screen.getByLabelText(/^organizador$/i), { target: { value: 'u-omar' } })
    fireEvent.click(screen.getByRole('button', { name: /autorizar en este evento/i }))
    await waitFor(() => {
      expect(props.onSetEventAccess).toHaveBeenCalledWith('u-omar', ['evt-other', EVENT_ID])
    })
  })

  it('no se muestra sin permiso de gestión', () => {
    const { container } = render(
      <I18nProvider>
        <AdminEventOrganizersSection
          canManage={false}
          eventId={EVENT_ID}
          eventTitle="Pitbull"
          onCreateOrganizer={vi.fn()}
          users={USERS}
        />
      </I18nProvider>,
    )
    expect(container.firstChild).toBeNull()
  })
})

describe('administradores de Seguridad del evento', () => {
  const SECURITY_USERS = [
    {
      id: 'u-coord',
      name: 'Cora Coordina',
      email: 'cora@plu.test',
      roleKey: 'coordinador_seguridad',
      eventAccess: [{ eventId: EVENT_ID, eventSlug: 'pitbull-classic-2026' }],
    },
    {
      id: 'u-admin',
      name: 'Ana Administra',
      email: 'ana@plu.test',
      roleKey: 'admin_plu_arg',
      eventAccess: [{ eventId: EVENT_ID, eventSlug: 'pitbull-classic-2026' }],
    },
    { id: 'u-admin2', name: 'Beto Admin', email: 'beto@plu.test', roleKey: 'admin_plu_arg', eventAccess: [] },
    ...USERS,
  ]

  it('muestra al Administrador general asignado, con su etiqueta, y permite sumar otro', () => {
    renderSection({ role: 'coordinador_seguridad', users: SECURITY_USERS })
    const list = screen.getByRole('list')
    expect(within(list).getByText(/cora coordina/i)).toBeTruthy()
    expect(within(list).getByText(/ana administra/i)).toBeTruthy()
    expect(within(list).getByText(/administrador general/i)).toBeTruthy()
    expect(within(list).queryByText(/olga organizadora/i)).toBeNull()
    expect(screen.getByRole('option', { name: /beto admin/i })).toBeTruthy()
  })

  it('muestra la función en Seguridad y la deja cambiar', async () => {
    const users = SECURITY_USERS.map((user) =>
      user.id === 'u-admin'
        ? { ...user, eventAccess: [{ eventId: EVENT_ID, eventSlug: 'pitbull-classic-2026', securityTitle: 'Staff técnico' }] }
        : user,
    )
    const onSetSecurityTitle = vi.fn(async () => [])
    renderSection({ role: 'coordinador_seguridad', users, onSetSecurityTitle })
    const list = screen.getByRole('list')
    expect(within(list).getByText('Staff técnico')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /función de ana administra/i }))
    const input = screen.getByLabelText(/función en seguridad/i)
    expect(input.value).toBe('Staff técnico')
    fireEvent.change(input, { target: { value: 'Jefe de puerta' } })
    fireEvent.click(screen.getByRole('button', { name: /^guardar$/i }))
    await waitFor(() => {
      expect(onSetSecurityTitle).toHaveBeenCalledWith('u-admin', EVENT_ID, 'Jefe de puerta')
    })
  })

  it('sin la acción no ofrece editar la función', () => {
    renderSection({ role: 'coordinador_seguridad', users: SECURITY_USERS })
    expect(screen.queryByRole('button', { name: /función de/i })).toBeNull()
  })

  it('la lista de Organizadores no suma administradores generales', () => {
    renderSection({ users: SECURITY_USERS })
    const list = screen.getByRole('list')
    expect(within(list).queryByText(/ana administra/i)).toBeNull()
    expect(screen.queryByRole('option', { name: /beto admin/i })).toBeNull()
  })
})
