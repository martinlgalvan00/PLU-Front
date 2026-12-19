import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import UsersSection from '../src/pages/admin/UsersSection.jsx'
import { planRoleChangeEventAccess } from '../src/services/staffAccessService.js'

/**
 * 12/12: pasar a una coordinadora de Seguridad a Administrador le borró los
 * eventos asignados y con ellos el único login que tenía (su clave de atleta
 * por el link de la puerta). Ahora se ve antes de confirmar. Datos inventados.
 */

const EVENTS = [
  { id: 'evt-a', title: 'Torneo A 2099', slug: 'torneo-a-2099' },
  { id: 'evt-b', title: 'Torneo B 2099', slug: 'torneo-b-2099' },
]

const COORDINATOR = {
  id: 'usr-coord',
  name: 'Celia Coordinadora',
  email: 'celia@pluarg.test',
  role: 'operador_plu_arg',
  roleKey: 'coordinador_seguridad',
  roleLabel: 'Administrador de Seguridad',
  status: 'active',
  eventScoped: true,
  eventAccess: [
    { eventId: 'evt-a', eventSlug: 'torneo-a-2099' },
    { eventId: 'evt-b', eventSlug: 'torneo-b-2099' },
  ],
  lastLoginMethod: 'athlete_password',
}

const ROLES = [
  { key: 'admin_plu_arg', name: 'Administrador', active: true, canAssign: true },
  { key: 'plu_arg', name: 'PLU', active: true, canAssign: true },
  { key: 'coordinador_seguridad', name: 'Administrador de Seguridad', active: true, canAssign: true },
  { key: 'organizador_evento', name: 'Organizador', active: true, canAssign: true },
]

beforeAll(() => {
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
})

afterEach(() => cleanup())

function renderUsers(onUpdateRole = vi.fn(async () => ({}))) {
  render(
    <I18nProvider>
      <UsersSection
        accessRoles={ROLES}
        adminEvents={EVENTS}
        canManageUsers
        onUpdateRole={onUpdateRole}
        users={[COORDINATOR]}
      />
    </I18nProvider>,
  )
  return onUpdateRole
}

const changeRoleTo = (roleKey) =>
  fireEvent.change(screen.getByRole('combobox', { name: 'Rol: Celia Coordinadora' }), {
    target: { value: roleKey },
  })

describe('qué pasa con los eventos al cambiar de rol', () => {
  it('a un rol global: confirmar; solo Administrador puede conservarlos', () => {
    expect(planRoleChangeEventAccess(COORDINATOR, 'admin_plu_arg')).toMatchObject({
      kind: 'confirm',
      canKeep: true,
      athleteOnly: true,
    })
    expect(planRoleChangeEventAccess(COORDINATOR, 'plu_arg')).toMatchObject({ kind: 'confirm', canKeep: false })
  })

  it('entre roles por evento conserva sus eventos; sin eventos no hay nada que avisar', () => {
    expect(planRoleChangeEventAccess(COORDINATOR, 'organizador_evento')).toEqual({
      kind: 'keep',
      eventIds: ['evt-a', 'evt-b'],
    })
    expect(planRoleChangeEventAccess({ ...COORDINATOR, eventAccess: [] }, 'plu_arg')).toEqual({ kind: 'none' })
  })
})

describe('Usuarios: aviso antes de quitar el acceso a la puerta', () => {
  it('a Administrador muestra qué eventos tiene y conserva el acceso por defecto', async () => {
    const onUpdateRole = renderUsers()
    changeRoleTo('admin_plu_arg')

    const dialog = screen.getByRole('alertdialog', { name: '¿Pasar a Celia Coordinadora a Administrador?' })
    expect(within(dialog).getByText('Torneo A 2099')).toBeTruthy()
    expect(within(dialog).getByText('Torneo B 2099')).toBeTruthy()
    const keep = within(dialog).getByRole('checkbox', { name: /mantener su acceso a estos eventos/i })
    expect(keep.checked).toBe(true)
    // Conservando, no se queda sin forma de entrar: no hay advertencia.
    expect(within(dialog).queryByText(/se queda sin forma de entrar/)).toBeNull()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cambiar rol' }))
    await waitFor(() =>
      expect(onUpdateRole).toHaveBeenCalledWith('usr-coord', 'admin_plu_arg', undefined, { keepEventAccess: true }),
    )
  })

  it('si no los conserva y su último ingreso fue con la clave de atleta, advierte que se queda sin entrar', async () => {
    const onUpdateRole = renderUsers()
    changeRoleTo('admin_plu_arg')
    const dialog = screen.getByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /mantener su acceso/i }))
    expect(within(dialog).getByText(/se queda sin forma de entrar/)).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cambiar rol' }))
    await waitFor(() =>
      expect(onUpdateRole).toHaveBeenCalledWith('usr-coord', 'admin_plu_arg', undefined, { keepEventAccess: false }),
    )
  })

  it('a un rol que no los admite solo advierte, y cancelar no cambia nada', () => {
    const onUpdateRole = renderUsers()
    changeRoleTo('plu_arg')
    const dialog = screen.getByRole('alertdialog', { name: '¿Pasar a Celia Coordinadora a PLU?' })
    expect(within(dialog).queryByRole('checkbox')).toBeNull()
    expect(within(dialog).getByText(/se queda sin forma de entrar/)).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(onUpdateRole).not.toHaveBeenCalled()
  })

  it('a otro rol por evento se aplica con sus eventos actuales, sin diálogo', async () => {
    const onUpdateRole = renderUsers()
    changeRoleTo('organizador_evento')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await waitFor(() =>
      expect(onUpdateRole).toHaveBeenCalledWith('usr-coord', 'organizador_evento', ['evt-a', 'evt-b']),
    )
  })
})
