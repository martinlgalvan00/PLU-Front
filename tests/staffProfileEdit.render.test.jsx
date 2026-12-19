import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import UsersSection from '../src/pages/admin/UsersSection.jsx'
import AdminEventSecuritySection from '../src/components/admin/AdminEventSecuritySection.jsx'
import {
  diffStaffProfile,
  matchesStaffQuery,
} from '../src/services/staffAccessService.js'
import { matchesSecurityMember } from '../src/services/securityTeamService.js'

/**
 * 12/12: editar y buscar empleados. En Usuarios se corrige nombre o mail (el
 * mail es con lo que se entra) y se busca también por DNI o teléfono de la
 * ficha de atleta con el mismo mail. En el equipo de Seguridad, buscador y
 * edición; cambiar el mail reenvía el acceso al corregido.
 */

beforeAll(() => {
  window.matchMedia ??= () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })
})

afterEach(() => cleanup())

const OPERATOR = {
  id: 'usr-op',
  name: 'Operadora Activa',
  email: 'op@pluarg.test',
  role: 'operador_plu_arg',
  roleKey: 'plu_arg',
  status: 'active',
}

function renderUsers(overrides = {}) {
  return render(
    <I18nProvider>
      <UsersSection
        accessRoles={[{ key: 'plu_arg', name: 'PLU', active: true, canAssign: true }]}
        adminEvents={[]}
        athletes={[]}
        canManageUsers
        onCreateUser={async () => ({})}
        onUpdateRole={async () => ({})}
        onUpdateStatus={async () => ({})}
        onUpdateProfile={async () => ({ user: OPERATOR, emailed: false })}
        users={[
          {
            id: 'usr-max',
            name: 'Super Admin',
            email: 'max@pluarg.test',
            role: 'admin_maximal',
            roleKey: 'admin_maximal',
            status: 'active',
          },
          OPERATOR,
        ]}
        {...overrides}
      />
    </I18nProvider>,
  )
}

function openEdit(name) {
  const row = screen.getByText(name).closest('tr')
  fireEvent.click(within(row).getByRole('button', { name: 'Más acciones' }))
  fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Editar nombre o mail' }))
  return screen.getByRole('dialog', { name: 'Editar empleado' })
}

describe('Usuarios: editar empleado', () => {
  it('corrige el nombre y manda solo lo que cambió', async () => {
    const onUpdateProfile = vi.fn(async () => ({
      user: { ...OPERATOR, name: 'Valeria Ortiz' },
      emailed: false,
    }))
    renderUsers({ onUpdateProfile })
    const sheet = openEdit('Operadora Activa')
    fireEvent.change(within(sheet).getByLabelText('Nombre'), { target: { value: '  Valeria   Ortiz ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))

    await waitFor(() =>
      expect(onUpdateProfile).toHaveBeenCalledWith('usr-op', { name: 'Valeria Ortiz' }, true),
    )
    expect(await screen.findByText('Datos de Valeria Ortiz actualizados.')).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'Editar empleado' })).toBeNull()
  })

  it('al cambiar el mail avisa que se manda una invitación nueva y muestra el enlace', async () => {
    const onUpdateProfile = vi.fn(async () => ({
      user: { ...OPERATOR, email: 'nueva@pluarg.test' },
      emailed: true,
      invitationUrl: 'https://plu.test/accept-staff-invitation?token=abc',
      invitationExpiresAt: '2026-12-19T12:00:00.000Z',
    }))
    renderUsers({ onUpdateProfile })
    const sheet = openEdit('Operadora Activa')
    fireEvent.change(within(sheet).getByLabelText('Email'), { target: { value: 'Nueva@PLUarg.test' } })
    expect(within(sheet).getByRole('note').textContent).toMatch(/invitación nueva/)
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))

    await waitFor(() =>
      expect(onUpdateProfile).toHaveBeenCalledWith('usr-op', { email: 'nueva@pluarg.test' }, true),
    )
    expect(await screen.findByDisplayValue('https://plu.test/accept-staff-invitation?token=abc')).toBeTruthy()
  })

  it('un mail que ya usa otra cuenta queda como error en la hoja', async () => {
    const taken = Object.assign(new Error('taken'), { status: 409 })
    renderUsers({ onUpdateProfile: vi.fn(async () => Promise.reject(taken)) })
    const sheet = openEdit('Operadora Activa')
    fireEvent.change(within(sheet).getByLabelText('Email'), { target: { value: 'otro@pluarg.test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(await within(sheet).findByRole('alert')).toHaveProperty(
      'textContent',
      'Ya existe un usuario con ese email.',
    )
  })

  it('al Super Admin no se le ofrece editar', () => {
    renderUsers()
    const row = screen.getByText('max@pluarg.test').closest('tr')
    const menuButton = within(row).queryByRole('button', { name: 'Más acciones' })
    if (menuButton) {
      fireEvent.click(menuButton)
      expect(within(screen.getByRole('menu')).queryByRole('menuitem', { name: 'Editar nombre o mail' })).toBeNull()
    }
  })

  it('busca por el DNI o el teléfono de su ficha de atleta', () => {
    renderUsers({
      athletes: [{ id: 'ath-1', email: 'OP@pluarg.test', documentId: '34.502.650', phone: '+54 11 5555-1234' }],
    })
    const search = screen.getByRole('searchbox', { name: 'Buscar por nombre, email, DNI o teléfono' })
    fireEvent.change(search, { target: { value: '34502650' } })
    expect(screen.getByText('Operadora Activa')).toBeTruthy()
    expect(screen.queryByText('Super Admin')).toBeNull()
    fireEvent.change(search, { target: { value: '5555 1234' } })
    expect(screen.getByText('Operadora Activa')).toBeTruthy()
    fireEvent.change(search, { target: { value: '99999999' } })
    expect(screen.queryByText('Operadora Activa')).toBeNull()
  })
})

const inDays = (days) => new Date(Date.now() + days * 86_400_000).toISOString()

function guard(index, overrides = {}) {
  return {
    id: `seg-${index}`,
    name: `Guardia ${index}`,
    email: `guardia${index}@pluarg.test`,
    role: 'seguridad_plu_arg',
    status: 'active',
    securityZoneId: 'z-1',
    securityZone: { id: 'z-1', name: index % 2 ? 'Puerta principal' : 'Calentamiento' },
    ...overrides,
  }
}

function mountSecurity(overrides = {}) {
  const team = [1, 2, 3, 4, 5, 6].map((index) => guard(index))
  return render(
    <I18nProvider>
      <AdminEventSecuritySection
        canManageUsers
        eventId="evt"
        eventSlug="pitbull-test"
        eventTitle="Pitbull Test"
        eventStartsAt={inDays(-1)}
        eventEndsAt={inDays(1)}
        onListSecurityUsers={async () => team}
        onListZones={async () => []}
        onCreateSecurityAccessLink={vi.fn(async () => ({ emailed: true }))}
        onUpdateSecurityUserStatus={async (id) => team.find((user) => user.id === id)}
        onUpdateSecurityUserProfile={vi.fn(async (id, changes) => ({
          user: { ...team.find((user) => user.id === id), ...changes },
          emailChanged: Boolean(changes.email),
        }))}
        {...overrides}
      />
    </I18nProvider>,
  )
}

describe('Seguridad del evento: buscar y editar', () => {
  it('filtra el equipo por nombre, mail o zona', async () => {
    mountSecurity()
    const search = await screen.findByRole('searchbox', { name: 'Buscar por nombre, mail o zona' })
    fireEvent.change(search, { target: { value: 'calentamiento' } })
    expect(screen.queryByText('Guardia 1')).toBeNull()
    expect(screen.getByText('Guardia 2')).toBeTruthy()
    fireEvent.change(search, { target: { value: 'guardia5@' } })
    expect(screen.getByText('Guardia 5')).toBeTruthy()
    expect(screen.queryByText('Guardia 2')).toBeNull()
    fireEvent.change(search, { target: { value: 'nadie' } })
    expect(screen.getByText('Nadie del equipo coincide con «nadie».')).toBeTruthy()
  })

  it('corregir el mail guarda y le reenvía el acceso al mail nuevo', async () => {
    const onUpdateSecurityUserProfile = vi.fn(async (id, changes) => ({
      user: { ...guard(3), ...changes },
      emailChanged: true,
    }))
    const onCreateSecurityAccessLink = vi.fn(async () => ({ emailed: true }))
    mountSecurity({ onUpdateSecurityUserProfile, onCreateSecurityAccessLink })
    fireEvent.click(await screen.findByRole('button', { name: 'Editar nombre o mail de Guardia 3' }))
    const sheet = screen.getByRole('dialog', { name: 'Editar empleado' })
    fireEvent.change(within(sheet).getByLabelText('Email'), { target: { value: 'nuevo@pluarg.test' } })
    expect(within(sheet).getByRole('note').textContent).toMatch(/enlace personal/)
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))

    await waitFor(() =>
      expect(onUpdateSecurityUserProfile).toHaveBeenCalledWith('seg-3', { email: 'nuevo@pluarg.test' }),
    )
    await waitFor(() =>
      expect(onCreateSecurityAccessLink).toHaveBeenCalledWith('seg-3', { sendEmail: true }),
    )
  })

  it('cambiar solo el nombre no reenvía nada', async () => {
    const onCreateSecurityAccessLink = vi.fn(async () => ({ emailed: true }))
    mountSecurity({ onCreateSecurityAccessLink })
    fireEvent.click(await screen.findByRole('button', { name: 'Editar nombre o mail de Guardia 4' }))
    const sheet = screen.getByRole('dialog', { name: 'Editar empleado' })
    fireEvent.change(within(sheet).getByLabelText('Nombre'), { target: { value: 'Nicolás Vera' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
    expect(await screen.findByText('Datos de Nicolás Vera actualizados.')).toBeTruthy()
    expect(onCreateSecurityAccessLink).not.toHaveBeenCalled()
  })
})

describe('reglas de búsqueda y edición', () => {
  it('diffStaffProfile manda solo lo que cambió, con el mail normalizado', () => {
    const user = { name: 'Ana Paz', email: 'ana@plu.test' }
    expect(diffStaffProfile(user, { name: 'Ana Paz', email: ' ANA@plu.test ' })).toEqual({})
    expect(diffStaffProfile(user, { name: 'Ana  María Paz', email: 'ana@plu.test' })).toEqual({
      name: 'Ana María Paz',
    })
    expect(diffStaffProfile(user, { name: 'Ana Paz', email: 'Nueva@plu.test' })).toEqual({
      email: 'nueva@plu.test',
    })
  })

  it('matchesStaffQuery: menos de 4 números no busca en DNI ni teléfono', () => {
    const user = { name: 'Ana Paz', email: 'ana@plu.test' }
    const athlete = { documentId: '30111222', phone: '1155551234' }
    expect(matchesStaffQuery(user, athlete, 'paz')).toBe(true)
    expect(matchesStaffQuery(user, athlete, '301')).toBe(false)
    expect(matchesStaffQuery(user, athlete, '30.111.222')).toBe(true)
    expect(matchesStaffQuery(user, null, '30111222')).toBe(false)
  })

  it('matchesSecurityMember ignora tildes y mayúsculas', () => {
    const member = { name: 'Valeria Ortiz', email: 'b@plu.test', securityZone: { name: 'Puerta' } }
    expect(matchesSecurityMember(member, 'VALERIA')).toBe(true)
    expect(matchesSecurityMember(member, 'puer')).toBe(true)
    expect(matchesSecurityMember(member, 'pesaje')).toBe(false)
  })
})
