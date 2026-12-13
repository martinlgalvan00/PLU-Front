// El diálogo se porta a `document.body`: sus estilos viven en la hoja del
// panel, así que la historia la importa igual que `AdminPage`.
import '../../styles/layout/admin-shell.css'
import '../../styles/pages/admin.css'
import { expect, userEvent, within } from 'storybook/test'
import RoleChangeAccessDialog from './RoleChangeAccessDialog.jsx'

/**
 * Aviso antes de cambiar el rol de alguien con acceso a la puerta de eventos.
 * Datos ficticios.
 */
export default {
  title: 'Admin/RoleChangeAccessDialog',
  component: RoleChangeAccessDialog,
  parameters: { layout: 'fullscreen' },
  args: {
    busy: false,
    error: '',
    events: [
      { id: 'evt-a', title: 'Torneo de Prueba 2099', slug: 'torneo-de-prueba-2099' },
      { id: 'evt-b', title: 'Copa Ficticia', slug: 'copa-ficticia' },
    ],
    onCancel: () => {},
    onConfirm: () => {},
    userName: 'Celia Coordinadora',
  },
}

/** A Administrador: puede conservar sus eventos (tildado por defecto). */
export const AAdministrador = {
  args: { canKeep: true, athleteOnly: true, roleName: 'Administrador' },
  play: async () => {
    const dialog = within(document.body).getByRole('alertdialog')
    const keep = within(dialog).getByRole('checkbox', { name: /mantener su acceso/i })
    await expect(keep).toBeChecked()
    await userEvent.click(keep)
    // El panel entra con una animación: se verifica presencia, no visibilidad.
    await expect(within(dialog).getByText(/se queda sin forma de entrar/)).toBeInTheDocument()
  },
}

/** A un rol que no admite eventos: solo advierte. */
export const AOtroRol = {
  args: { canKeep: false, athleteOnly: true, roleName: 'PLU' },
}
