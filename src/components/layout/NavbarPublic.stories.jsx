import { getDefaultPermissionsForRole } from '../../lib/permissions.js'
import NavbarPublic from './NavbarPublic.jsx'

export default {
  title: 'Layout/NavbarPublic',
  component: NavbarPublic,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  args: {
    activeView: 'home',
    onNavigate: () => {},
    onLogout: () => {},
    session: null,
  },
}

export const LoggedOut = {}

export const LoggedIn = {
  args: {
    session: { name: 'Juan Pérez', role: 'athlete_plu' },
  },
}

// Sesión staff real: con `role: 'admin'` y sin permisos el panel no se abría y
// la story no mostraba el acceso a Administración.
export const AdminSession = {
  args: {
    session: {
      id: 'demo-admin',
      name: 'Admin PLU',
      role: 'admin_maximal',
      roleKey: 'admin_maximal',
      permissions: getDefaultPermissionsForRole('admin_maximal'),
    },
  },
}

// Staff que ya abrió su cuenta de atleta: Perfil y Administración conviven.
export const AthleteWithStaffAccess = {
  args: {
    activeView: 'profile',
    session: {
      id: 'demo-athlete-from-staff',
      name: 'Admin PLU',
      role: 'athlete_plu',
      athleteId: 'ath-001',
      staffAvailable: true,
    },
  },
}

// Afiliado con derecho a remera que todavía no eligió el talle.
export const ShirtSizePending = {
  args: {
    session: { name: 'Juan Pérez', role: 'athlete_plu' },
    shirtSeasons: ['2027'],
  },
}

export const ProfileNoticeUnread = {
  args: {
    session: { name: 'Juan Pérez', role: 'athlete_plu' },
    profileNoticeUnread: true,
    profileNotice: {
      id: 'notice-1',
      missingFields: ['phone', 'estimatedWeight'],
      message:
        'Para inscribirte a un evento oficial, completá en tu cuenta los datos de contacto y de competencia.',
    },
  },
}
