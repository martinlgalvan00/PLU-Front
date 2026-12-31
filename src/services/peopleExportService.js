import { apiPost } from '../lib/api.js'
import { readPreference, writePreference } from '../lib/adminPreferences.js'
import {
  isPeopleGroup,
  PEOPLE_FIELD_PRESETS,
  PEOPLE_FIELDS,
  PEOPLE_GROUPABLE_FIELDS,
  PEOPLE_NAME_FIELD,
  peopleFieldLabel,
  preparePeopleRows,
} from '../../shared/peopleExport.js'
import { createCsv, createXlsx, downloadBlob } from './exportService.js'
import { loadOfficialLogoDataUrl } from './membershipExportService.js'

const PATH = '/api/exports/people'
const SETUP_KEY = 'plu-admin-people-export'

export const DEFAULT_PEOPLE_SETUP = Object.freeze({
  groups: ['members'],
  match: 'any',
  fields: PEOPLE_FIELD_PRESETS.contact,
  groupBy: '',
})

/** La última combinación usada en este navegador. Guarda opciones, nunca datos de personas. */
export function readPeopleSetup() {
  try {
    const stored = JSON.parse(readPreference(SETUP_KEY) ?? 'null')
    const groups = (stored?.groups ?? []).filter(isPeopleGroup)
    const fields = (stored?.fields ?? []).filter((key) => PEOPLE_FIELDS.includes(key))
    if (!groups.length || !fields.length) return DEFAULT_PEOPLE_SETUP
    return {
      groups,
      match: stored.match === 'all' ? 'all' : 'any',
      fields: [PEOPLE_NAME_FIELD, ...new Set(fields.filter((key) => key !== PEOPLE_NAME_FIELD))],
      groupBy: PEOPLE_GROUPABLE_FIELDS.includes(stored.groupBy) ? stored.groupBy : '',
    }
  } catch {
    return DEFAULT_PEOPLE_SETUP
  }
}

export const savePeopleSetup = (setup) => writePreference(SETUP_KEY, JSON.stringify(setup))

export async function countPeople({ groups, match }, { signal } = {}) {
  const body = await apiPost(`${PATH}/count`, { groups, match }, { signal })
  if (!Number.isInteger(body?.total)) throw new Error('Respuesta inválida.')
  return body.total
}

function fileName(title, extension, generatedAt) {
  const stamp = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Argentina/Buenos_Aires',
    dateStyle: 'short',
  }).format(new Date(generatedAt))
  return `${title.trim() || 'Personas PLU'} ${stamp}.${extension}`
}

export async function downloadPeople(format, { groups, match, fields, groupBy, title, locale }) {
  const dataset = await apiPost(PATH, {
    groups,
    match,
    fields,
    format,
    ...(groupBy ? { groupBy } : {}),
  })
  if (dataset.rows.length === 0) return { count: 0 }

  const name = fileName(title, format, dataset.generatedAt)
  if (format === 'pdf') {
    const [{ buildPeoplePdf }, logoDataUrl] = await Promise.all([
      import('../../shared/peoplePdf.js'),
      loadOfficialLogoDataUrl(),
    ])
    const pdf = buildPeoplePdf(dataset, {
      fields,
      groupBy: groupBy || null,
      selection: { groups, match },
      title,
      locale,
      logoDataUrl,
    })
    downloadBlob(pdf.output('blob'), name)
  } else {
    const rows = preparePeopleRows(dataset.rows, { fields, groupBy: groupBy || null, locale }).map(
      ({ values }) =>
        Object.fromEntries(fields.map((key) => [peopleFieldLabel(key, locale), values[key]])),
    )
    if (format === 'xlsx') await createXlsx(name, rows, locale === 'en' ? 'People' : 'Personas')
    else createCsv(name, rows)
  }
  return { count: dataset.total }
}

/** Mails sin repetir ni rebotados. Si el navegador no deja copiar, baja un .txt. */
export async function copyPeopleEmails({ groups, match }) {
  const dataset = await apiPost(PATH, { groups, match, format: 'emails' })
  const emails = [...new Set(dataset.rows.map((row) => row.email))].sort()
  if (emails.length === 0) return { count: 0 }
  const text = emails.join(', ')
  try {
    await navigator.clipboard.writeText(text)
    return { count: emails.length, copied: true }
  } catch {
    downloadBlob(
      new Blob([text], { type: 'text/plain;charset=utf-8' }),
      fileName('Mails PLU', 'txt', dataset.generatedAt),
    )
    return { count: emails.length, copied: false }
  }
}
