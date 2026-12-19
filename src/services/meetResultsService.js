import { apiGet, apiPost, apiRequest } from '../lib/api.js'

export function getEventResults(slug) {
  return apiGet(`/api/events/${encodeURIComponent(slug)}/results`)
}

export function getPublishedMeetCompetition() {
  return apiGet('/api/events/results/competition')
}

export function listOpenPowerliftingMeets(slug) {
  return apiRequest(`/api/events/${encodeURIComponent(slug)}/results/opl-meets`, {
    timeoutMs: 60000,
  })
}

export function importEventResults(slug, { csv, apply = false }) {
  return apiPost(`/api/events/${encodeURIComponent(slug)}/results/import`, { csv, apply })
}

export function importOpenPowerliftingResults(slug, { meetId, apply = false }) {
  return apiRequest(`/api/events/${encodeURIComponent(slug)}/results/import-opl`, {
    method: 'POST',
    body: JSON.stringify({ meetId, apply }),
    timeoutMs: 30000,
  })
}

export function proposeRecordsFromPublishedSheet(eventSlug) {
  return apiPost('/api/records/admin/from-sheet', { eventSlug })
}

export function publishEventResults(slug) {
  return apiPost(`/api/events/${encodeURIComponent(slug)}/results/publish`, {})
}

export function unpublishEventResults(slug) {
  return apiPost(`/api/events/${encodeURIComponent(slug)}/results/unpublish`, {})
}
