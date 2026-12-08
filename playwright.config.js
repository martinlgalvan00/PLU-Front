import { defineConfig, devices } from '@playwright/test'
import { resolveLocalSupabase } from './e2e/local-supabase.js'
import {
  LOCAL_API_URL as API_URL,
  LOCAL_WEB_PORT as WEB_PORT,
  LOCAL_WEB_URL as WEB_URL,
  buildLocalServerEnv,
  buildLocalWebEnv,
} from './e2e/local-env.js'

/**
 * E2E de checkout — corre contra Supabase LOCAL (Docker) + API con
 * `PAYMENTS_MOCK=true`, en puertos dedicados (3011/5183) para no chocar con
 * `npm run dev` (3001/5173). Mismo patrón que scripts/e2e-mercado-pago.mjs.
 *
 * Prerrequisito: `npx supabase start`. Nunca lee `.env` (proyecto hosteado,
 * real y persistente) — ver e2e/local-supabase.js. El entorno es el mismo que
 * usa `npm run dev:local` (e2e/local-env.js).
 */
const supabase = resolveLocalSupabase()
const serverEnv = buildLocalServerEnv(supabase)
const webEnv = buildLocalWebEnv(supabase)

export default defineConfig({
  testDir: './e2e',
  // Los flujos con API simulada tienen su propia config (playwright.flows.config.js).
  testIgnore: ['flows/**'],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  // En CI, un reintento: el primer test de la suite puede llegar antes de que
  // Vite termine de compilar el chunk que pide, y en runners cargados hubo
  // cierres del pase de puerta durante una captura que en local no se repiten.
  // Lo que pasa al segundo intento queda como "flaky" en el reporte.
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { outputFolder: 'e2e/.report', open: 'never' }]],
  outputDir: 'e2e/.test-results',
  globalSetup: './e2e/global-setup.js',
  globalTeardown: './e2e/global-teardown.js',
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node server/index.js',
      url: `${API_URL}/health`,
      env: serverEnv,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npx vite --port ${WEB_PORT} --strictPort`,
      url: WEB_URL,
      env: webEnv,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
})
