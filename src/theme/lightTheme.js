// src/theme/lightTheme.js
import { theme } from 'antd'
import { sharedThemeTokens } from './tokens'

// Paleta "Precision & Control": los mismos valores que los --admin-* de
// src/styles/themes/light.css. Blanco, superficies frías y el azul nacional
// como único acento.
export const lightTheme = {
  algorithm: theme.defaultAlgorithm,
  token: {
    ...sharedThemeTokens,
    colorPrimary: '#194f91',
    colorInfo: '#194f91',
    colorLink: '#194f91',
    colorBgBase: '#f5f8fc',
    colorBgContainer: '#ffffff',
    colorBgElevated: '#ffffff',
    colorBgLayout: '#f5f8fc',

    // Texto
    colorTextBase: '#101e30',
    colorTextSecondary: '#33475e',
    colorTextQuaternary: '#52667d',

    // Bordes
    colorBorder: '#dce7f0',
    colorBorderSecondary: '#e4edf5',
  },
  // Botón principal: azul nacional con texto blanco (≈8:1).
  button: {
    colorPrimary: '#194f91',
    colorPrimaryHover: '#173c68',
    colorPrimaryActive: '#123056',
    primaryColor: '#ffffff',
  },
}
