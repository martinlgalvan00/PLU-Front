// src/theme/darkTheme.js
import { theme } from 'antd'
import { sharedThemeTokens } from './tokens'

// Paleta "Precision & Control": los mismos valores que los --admin-* de
// src/styles/themes/dark.css. Obsidiana, superficies azul noche y el celeste
// como único acento (orden activo, tabs, switch, foco, paginación y botón
// principal).
export const darkTheme = {
  algorithm: theme.darkAlgorithm,
  token: {
    ...sharedThemeTokens,
    colorPrimary: '#75bfea',
    colorInfo: '#75bfea',
    colorLink: '#75bfea',
    colorBgBase: '#05070a',
    colorBgContainer: '#111923',
    colorBgElevated: '#182536',
    colorBgLayout: '#05070a',

    // Texto
    colorTextBase: '#f5faff',
    colorTextSecondary: '#c9d6e3',
    colorTextQuaternary: '#8fa1b5',

    // Bordes
    colorBorder: '#26374a',
    colorBorderSecondary: '#1e2d3e',
  },
  // Botón principal: celeste con texto obsidiana (≈10:1); antd pondría blanco.
  button: {
    colorPrimary: '#75bfea',
    colorPrimaryHover: '#99d2f2',
    colorPrimaryActive: '#5aa9d9',
    primaryColor: '#05070a',
  },
}
