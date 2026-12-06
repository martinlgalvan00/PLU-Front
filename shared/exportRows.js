/**
 * Builders y serialización de exportaciones admin / PLU USA.
 * Compartido entre browser y API para no desincronizar columnas ni fechas.
 */

import {
  referenceDateForExport,
  resolveDivisionExportFields,
  toCalendarDate,
  todayCalendarDate,
} from './ageDivision.js'
import { registrationDeclaredTotalView } from './declaredMeetTotal.js'
import { formatModalities } from './registrationSelection.js'

export const EXPORT_ROW_LIMIT = 5000

/** Fecha de calendario YYYY-MM-DD (ISO, DD/MM/YYYY, etc.) sin Date/TZ. */
export function normalizeExportDate(value) {
  return toCalendarDate(value)
}

/**
 * Fecha de la planilla de importación: `DD/MM/YYYY`.
 * Parte del día de calendario ya normalizado, sin pasar por la zona horaria.
 */
export function formatExportDateDmy(value) {
  const iso = toCalendarDate(value)
  if (!iso) return ''
  const [year, month, day] = iso.split('-')
  if (!year || !month || !day) return ''
  return `${day}/${month}/${year}`
}

/**
 * Peso declarado para la planilla. Conserva los decimales (`67.5` no pasa a `67`).
 */
export function formatDeclaredBodyWeight(value) {
  if (value == null || value === '') return ''
  const raw = String(value).trim().replace(/\s*kg$/i, '').replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(raw)) return ''
  if (!raw.includes('.')) return raw
  return raw.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
}

export { referenceDateForExport }

export function buildAdminExportRows(registrations, athletes, memberships, payments) {
  const athletesById = new Map((athletes ?? []).map((item) => [item.id, item]))
  const membershipsByAthlete = new Map((memberships ?? []).map((item) => [item.athleteId, item]))
  const paymentsByAthlete = new Map((payments ?? []).map((item) => [item.athleteId, item]))
  const exportDay = todayCalendarDate()

  return (registrations ?? []).map((registration) => {
    const athlete = athletesById.get(registration.athleteId)
    const membership = membershipsByAthlete.get(registration.athleteId)
    const payment = paymentsByAthlete.get(registration.athleteId)
    const referenceDate = referenceDateForExport(registration, exportDay)
    const declaredTotal = registrationDeclaredTotalView(registration)
    const declaredDivision = registration.division ?? athlete?.division ?? ''
    const divisionFields = resolveDivisionExportFields(
      athlete?.birthDate,
      referenceDate,
      declaredDivision,
    )

    return {
      atleta: athlete?.fullName ?? '',
      documento: athlete?.documentId ?? '',
      email: athlete?.email ?? '',
      telefono: athlete?.phone ?? '',
      pais: athlete?.country ?? '',
      provincia: athlete?.province ?? '',
      ciudad: athlete?.city ?? '',
      gimnasio: athlete?.gym ?? '',
      sexo: athlete?.sex ?? '',
      fecha_nacimiento: normalizeExportDate(athlete?.birthDate),
      division: divisionFields.division,
      division_inscrita: divisionFields.divisionDeclared,
      division_desajuste: divisionFields.divisionMismatch ? '1' : '',
      division_open_upgrade: divisionFields.divisionOpenUpgrade ? '1' : '',
      segunda_division: registration.secondaryDivision ?? '',
      modalidades: formatModalities(registration.modalities),
      categoria: (registration.categories?.length ? registration.categories : [registration.category])
        .filter(Boolean)
        .join(' + '),
      peso: registration.bodyweight ?? '',
      primer_torneo:
        registration.isFirstMeet == null ? '' : registration.isFirstMeet ? 'si' : 'no',
      maximo_total_kg: declaredTotal?.kg ?? '',
      origen_total:
        declaredTotal?.source === 'training'
          ? 'entrenando'
          : declaredTotal?.source === 'competition'
            ? 'competencia'
            : '',
      codigo_afiliado: membership?.memberCode ?? '',
      estado_afiliacion: membership?.status ?? '',
      evento: registration.event ?? '',
      estado_inscripcion: registration.status ?? '',
      estado_pago: payment?.status ?? '',
      referencia_pago: payment?.reference ?? '',
    }
  })
}

export function buildPluUsaExportRows(athletes, memberships, registrations) {
  const membershipsByAthlete = new Map((memberships ?? []).map((item) => [item.athleteId, item]))
  const registrationsByAthlete = new Map((registrations ?? []).map((item) => [item.athleteId, item]))
  const exportDay = todayCalendarDate()

  return (athletes ?? []).map((athlete) => {
    const membership = membershipsByAthlete.get(athlete.id)
    const registration = registrationsByAthlete.get(athlete.id)
    const nameParts = String(athlete.fullName ?? '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    const referenceDate = referenceDateForExport(registration, exportDay)
    const declaredDivision = registration?.division || athlete.division || ''
    const divisionFields = resolveDivisionExportFields(
      athlete.birthDate,
      referenceDate,
      declaredDivision,
    )

    return {
      member_code: membership?.memberCode || '',
      first_name: nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : nameParts[0] || '',
      last_name: nameParts.length > 1 ? nameParts.at(-1) : '',
      document_id: athlete.documentId ?? '',
      birth_date: normalizeExportDate(athlete.birthDate),
      gender: athlete.sex ?? '',
      country: athlete.country ?? '',
      state: athlete.province ?? '',
      city: athlete.city ?? '',
      gym: athlete.gym ?? '',
      division: divisionFields.division,
      division_entered: divisionFields.divisionDeclared,
      division_mismatch: divisionFields.divisionMismatch ? '1' : '',
      division_open_upgrade: divisionFields.divisionOpenUpgrade ? '1' : '',
      category:
        (registration?.categories?.length ? registration.categories : [registration?.category])
          .filter(Boolean)
          .join(' + ') || athlete.category || '',
      bodyweight: registration?.bodyweight || athlete.estimatedWeight || '',
      membership_year: membership?.year || '2026',
      membership_status: membership?.status || '',
      membership_start: normalizeExportDate(membership?.startDate),
      membership_expiration: normalizeExportDate(membership?.expirationDate),
      event_name: registration?.event || '',
      registration_status: registration?.status || '',
      payment_status: registration?.paymentStatus || '',
    }
  })
}

/**
 * Excel y Sheets ejecutan como fórmula la celda de un CSV que empieza con
 * = + - @ (o tab/CR). Nombres, gimnasios y notas los escribe el atleta: uno
 * llamado `=HYPERLINK(...)` terminaba como link activo en la planilla del
 * admin. El apóstrofo inicial la deja como texto. Teléfonos y números con signo
 * (+54 11…, -5) pasan intactos: sin letras no hay fórmula que ejecutar.
 */
export function neutralizeCsvFormula(value) {
  const text = String(value ?? '')
  if (!/^[=+\-@\t\r]/.test(text) || /^[+-][\d\s().,-]*$/.test(text)) return text
  return `'${text}`
}

export function serializeCsv(rows, { bom = true } = {}) {
  if (!rows?.length) return null

  const headers = Object.keys(rows[0])
  const escape = (value) => `"${neutralizeCsvFormula(value).replaceAll('"', '""')}"`
  const csv = [
    headers.join(','),
    ...rows.map((row) => headers.map((key) => escape(row[key])).join(',')),
  ].join('\n')

  return bom ? `\uFEFF${csv}` : csv
}

function escapeXml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function sanitizeSheetName(name) {
  const cleaned = String(name ?? 'Hoja1')
    .replaceAll(/[[\]:*?/\\]/g, ' ')
    .trim()
  return (cleaned || 'Hoja1').slice(0, 31)
}

/**
 * SpreadsheetML 2003 (.xls) sin dependencias.
 * - `incompleteRowIndexes`: filas de datos (0-based) en amarillo.
 * - `mismatchRowIndexes`: filas con división inscrita ≠ calculada (azul).
 * - `emptyCells`: [{ row, column }] celdas vacías requeridas (coral).
 * - `columnWidths`: anchos en px por orden de columna.
 * - `theme: 'lifters'`: tipografía y bordes más de planilla.
 */
function indexSet(value) {
  if (value instanceof Set) return value
  if (Array.isArray(value)) return new Set(value)
  return new Set()
}

function buildWorksheetXml(
  rows,
  sheetName,
  {
    incompleteRowIndexes = null,
    mismatchRowIndexes = null,
    emptyCells = null,
    columnWidths = null,
    freezeHeader = true,
    theme = 'default',
  } = {},
) {
  if (!rows?.length) return ''

  const incomplete = indexSet(incompleteRowIndexes)
  const mismatch = indexSet(mismatchRowIndexes)
  const emptySet = new Set((emptyCells ?? []).map((cell) => `${cell.row}::${cell.column}`))
  const headers = Object.keys(rows[0])
  const isLifters = theme === 'lifters'
  const headerHeight = isLifters ? ' ss:Height="28"' : ''
  const rowHeight = isLifters ? ' ss:Height="20"' : ''

  const colDefs =
    Array.isArray(columnWidths) && columnWidths.length
      ? columnWidths
          .map((width, index) => {
            const w = Number(width) || 100
            return `<Column ss:Index="${index + 1}" ss:AutoFitWidth="0" ss:Width="${w}"/>`
          })
          .join('')
      : ''

  const headerRow = `<Row ss:StyleID="Header"${headerHeight}>${headers
    .map((key) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${escapeXml(key)}</Data></Cell>`)
    .join('')}</Row>`

  const body = rows
    .map((row, index) => {
      // Incompleto (faltantes) gana sobre desajuste de división.
      const rowStyle = incomplete.has(index)
        ? 'Incomplete'
        : mismatch.has(index)
          ? 'Mismatch'
          : index % 2 === 1
            ? 'Alt'
            : 'Data'
      return `<Row ss:StyleID="${rowStyle}"${rowHeight}>${headers
        .map((key) => {
          const isEmpty = emptySet.has(`${index}::${key}`)
          const cellStyle = isEmpty ? 'EmptyCell' : rowStyle
          return `<Cell ss:StyleID="${cellStyle}"><Data ss:Type="String">${escapeXml(row[key])}</Data></Cell>`
        })
        .join('')}</Row>`
    })
    .join('')

  const freeze = freezeHeader
    ? `<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
  <FreezePanes/>
  <FrozenNoSplit/>
  <SplitHorizontal>1</SplitHorizontal>
  <TopRowBottomPane>1</TopRowBottomPane>
  <ActivePane>2</ActivePane>
 </WorksheetOptions>`
    : ''

  return `<Worksheet ss:Name="${escapeXml(sanitizeSheetName(sheetName))}">
  <Table>
   ${colDefs}
   ${headerRow}
   ${body}
  </Table>
  ${freeze}
 </Worksheet>`
}

/**
 * SpreadsheetML 2003 (.xls) sin dependencias.
 * - `extraSheets`: hojas adicionales `[{ sheetName, rows, ...mismas opciones de estilo }]`.
 */
export function serializeSpreadsheet(
  rows,
  sheetName = 'Hoja1',
  {
    incompleteRowIndexes = null,
    mismatchRowIndexes = null,
    emptyCells = null,
    columnWidths = null,
    freezeHeader = true,
    theme = 'default',
    extraSheets = null,
  } = {},
) {
  if (!rows?.length) return null

  const isLifters = theme === 'lifters'
  const headerFill = isLifters ? '#0F172A' : '#1C1917'
  const headerFont = 'Calibri'
  const dataFont = 'Calibri'

  const primary = buildWorksheetXml(rows, sheetName, {
    incompleteRowIndexes,
    mismatchRowIndexes,
    emptyCells,
    columnWidths,
    freezeHeader,
    theme,
  })

  const extras = (Array.isArray(extraSheets) ? extraSheets : [])
    .filter((sheet) => sheet?.rows?.length && sheet?.sheetName)
    .map((sheet) =>
      buildWorksheetXml(sheet.rows, sheet.sheetName, {
        incompleteRowIndexes: sheet.incompleteRowIndexes ?? null,
        mismatchRowIndexes: sheet.mismatchRowIndexes ?? null,
        emptyCells: sheet.emptyCells ?? null,
        columnWidths: sheet.columnWidths ?? null,
        freezeHeader: sheet.freezeHeader ?? false,
        theme: sheet.theme ?? theme,
      }),
    )
    .join('\n ')

  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Header">
   <Font ss:FontName="${headerFont}" ss:Bold="1" ss:Color="#FFFFFF" ss:Size="11"/>
   <Interior ss:Color="${headerFill}" ss:Pattern="Solid"/>
   <Alignment ss:Horizontal="Left" ss:Vertical="Center" ss:WrapText="1"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#334155"/>
   </Borders>
  </Style>
  <Style ss:ID="Data">
   <Font ss:FontName="${dataFont}" ss:Size="10" ss:Color="#1E293B"/>
   <Alignment ss:Vertical="Center"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
   </Borders>
  </Style>
  <Style ss:ID="Alt">
   <Font ss:FontName="${dataFont}" ss:Size="10" ss:Color="#1E293B"/>
   <Interior ss:Color="#F8FAFC" ss:Pattern="Solid"/>
   <Alignment ss:Vertical="Center"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
   </Borders>
  </Style>
  <Style ss:ID="Incomplete">
   <Font ss:FontName="${dataFont}" ss:Size="10" ss:Color="#78350F"/>
   <Interior ss:Color="#FEF3C7" ss:Pattern="Solid"/>
   <Alignment ss:Vertical="Center"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#F59E0B"/>
   </Borders>
  </Style>
  <Style ss:ID="Mismatch">
   <Font ss:FontName="${dataFont}" ss:Size="10" ss:Color="#1E3A8A"/>
   <Interior ss:Color="#DBEAFE" ss:Pattern="Solid"/>
   <Alignment ss:Vertical="Center"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#60A5FA"/>
   </Borders>
  </Style>
  <Style ss:ID="EmptyCell">
   <Font ss:FontName="${dataFont}" ss:Size="10" ss:Color="#9A3412"/>
   <Interior ss:Color="#FFEDD5" ss:Pattern="Solid"/>
   <Alignment ss:Vertical="Center"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#FB923C"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#FB923C"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#FB923C"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#FB923C"/>
   </Borders>
  </Style>
 </Styles>
 ${primary}
 ${extras}
</Workbook>`
}
