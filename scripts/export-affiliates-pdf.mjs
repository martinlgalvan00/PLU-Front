#!/usr/bin/env node
/**
 * export-affiliates-pdf.mjs — PLU ARG
 *
 * Genera el padrón completo y actualizado de afiliados en PDF usando la misma
 * plantilla que el panel administrativo (`shared/affiliatesPdf.js`) y lo guarda
 * en el Escritorio del usuario.
 *
 * Uso:
 *   npm run affiliates:pdf
 *   npm run affiliates:pdf -- --dated
 *   npm run affiliates:pdf -- --status activa
 *   npm run affiliates:pdf -- --out "C:\ruta\mi-padron.pdf"
 *   npm run affiliates:pdf -- --env .env.prod
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadEnvFile } from 'node:process'
import { createClient } from '@supabase/supabase-js'
import {
  affiliatesRosterFileName,
  buildAffiliatesRosterPdf,
  prepareAffiliateRosterRows,
} from '../shared/affiliatesPdf.js'
import { loadMembershipsExportData } from '../server/modules/athletes/membershipsExportData.js'

const args = process.argv.slice(2)
const hasFlag = (name) => args.includes(`--${name}`)
const readOption = (name) => {
  const index = args.indexOf(`--${name}`)
  if (index === -1 || index + 1 >= args.length) return null
  return args[index + 1]
}

const envPath = readOption('env')
try {
  if (envPath) loadEnvFile(envPath)
  else loadEnvFile()
} catch (error) {
  if (envPath) {
    console.error(`No se pudo cargar el archivo de entorno "${envPath}": ${error.message}`)
    process.exit(1)
  }
}

const supabaseUrl = process.env.SUPABASE_URL?.trim()
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()

if (!supabaseUrl || !serviceRoleKey) {
  console.error(
    'Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en el entorno (.env).',
  )
  process.exit(1)
}

function resolveDesktopDir() {
  const home = os.homedir()
  const oneDrive = process.env.OneDrive || process.env.OneDriveConsumer
  const candidates = [
    oneDrive && path.join(oneDrive, 'Escritorio'),
    oneDrive && path.join(oneDrive, 'Desktop'),
    path.join(home, 'OneDrive', 'Escritorio'),
    path.join(home, 'OneDrive', 'Desktop'),
    path.join(home, 'Desktop'),
    path.join(home, 'Escritorio'),
  ].filter(Boolean)

  for (const dir of candidates) {
    if (existsSync(dir)) return dir
  }
  return path.join(home, 'Desktop')
}

const statusFilter = readOption('status')
const queryFilter = readOption('query')
const gymFilter = readOption('gym')
const divisionFilter = readOption('division')
const expiringFilter = hasFlag('expiring') ? 'soon' : 'all'
const locale = readOption('locale') === 'en' ? 'en' : 'es'

const hasFilters = Boolean(
  (statusFilter && statusFilter !== 'all') ||
    queryFilter ||
    (gymFilter && gymFilter !== 'all') ||
    (divisionFilter && divisionFilter !== 'all') ||
    expiringFilter === 'soon',
)

const filters = hasFilters
  ? {
      query: queryFilter ?? '',
      status: statusFilter ?? 'all',
      expiring: expiringFilter,
      gym: gymFilter ?? 'all',
      division: divisionFilter ?? 'all',
    }
  : null

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
})

const dataset = await loadMembershipsExportData(supabase)
const generatedAt = new Date(dataset.generatedAt)

const { rows, summary } = prepareAffiliateRosterRows(dataset.rows, {
  locale,
  today: generatedAt,
  filters,
})

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const logoPath = path.resolve(scriptDir, '..', 'src', 'assets', 'PLU Official Letterhead Logo.png')
let logoDataUrl = null
if (existsSync(logoPath)) {
  logoDataUrl = `data:image/png;base64,${readFileSync(logoPath).toString('base64')}`
}

const pdf = buildAffiliatesRosterPdf(dataset.rows, {
  locale,
  generatedAt,
  filters,
  truncated: dataset.truncated,
  logoDataUrl,
})

const customOut = readOption('out')
const desktopDir = resolveDesktopDir()
const defaultName = hasFlag('dated')
  ? affiliatesRosterFileName(generatedAt, { filtered: hasFilters })
  : 'Padron-Afiliados-PLU-Actualizado.pdf'
const outputPath = customOut ? path.resolve(customOut) : path.join(desktopDir, defaultName)

mkdirSync(path.dirname(outputPath), { recursive: true })
const buffer = Buffer.from(pdf.output('arraybuffer'))
writeFileSync(outputPath, buffer)

console.log(`PDF actualizado guardado en: ${outputPath}`)
console.log(`Proyecto Supabase: ${new URL(supabaseUrl).host}`)
console.log(
  `Afiliados incluidos: ${rows.length} (Activas: ${summary.active}, Por vencer: ${summary.expiringSoon}, Programadas: ${summary.scheduled}, Pendientes: ${summary.pendingPayment}, Vencidas/Baja: ${summary.inactive})`,
)
if (dataset.truncated) {
  console.warn('Aviso: se alcanzó el límite máximo de filas del reporte.')
}
