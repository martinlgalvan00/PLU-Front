import { createHash } from 'node:crypto'
import { logger } from '../../lib/logger.js'
import { isMissingRelation } from '../../lib/supabaseRpc.js'

/**
 * Libro de auditoría encadenado (migración 20280110100000_audit_ledger).
 *
 * La base guarda cada ingreso, escaneo y asiento de auditoría con el sha256 de
 * su contenido (`leaf_hash`). El sellado los encadena:
 *   chain_hash(n) = sha256(chain_hash(n-1) + ':' + leaf_hash(n) + ':' + n)
 * y el servidor firma con Ed25519 cada punto de control. Este módulo:
 *   - sella y firma (`sealAuditLedger`);
 *   - recorre la cadena entera y la verifica (`verifyAuditLedger`);
 *   - cruza las filas vivas de una orden con lo sellado (`ledgerIntegrityFor`),
 *     para que la traza diga si alguien editó un ingreso después.
 *
 * Todo es de solo lectura salvo el sellado. Sin la migración aplicada, cada
 * función responde "no disponible" en vez de romper la ruta que la llama.
 */

export const GENESIS_HASH = '0'.repeat(64)
const PAGE_SIZE = 1000
const LEDGER_COLUMNS = 'id, source, op, source_id, body, leaf_hash, seq, prev_hash, chain_hash'

export function sha256Hex(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex')
}

export function chainHashFor(prevHash, leafHash, seq) {
  return sha256Hex(`${prevHash}:${leafHash}:${seq}`)
}

/** Lo que firma el servidor en cada punto de control. */
export function checkpointPayload(checkpoint) {
  return {
    kind: 'audit-ledger-checkpoint',
    seq: Number(checkpoint.seq),
    chainHash: checkpoint.chain_hash,
    entries: Number(checkpoint.entries),
  }
}

function sameCheckpoint(payload, checkpoint) {
  const expected = checkpointPayload(checkpoint)
  return (
    payload?.kind === expected.kind &&
    payload?.seq === expected.seq &&
    payload?.chainHash === expected.chainHash &&
    payload?.entries === expected.entries
  )
}

/**
 * Verifica un tramo contiguo de filas selladas (ordenadas por seq). Puro.
 * `prevHash` es el chain_hash de la fila anterior al tramo.
 */
export function verifyLedgerRows(rows, { prevHash = GENESIS_HASH, prevSeq = 0 } = {}) {
  let expectedPrev = prevHash
  let expectedSeq = prevSeq
  for (const row of rows) {
    const seq = Number(row.seq)
    expectedSeq += 1
    if (seq !== expectedSeq) return { ok: false, break: { seq, reason: 'gap', expectedSeq } }
    if (sha256Hex(row.body) !== row.leaf_hash) return { ok: false, break: { seq, reason: 'leaf_mismatch' } }
    if (row.prev_hash !== expectedPrev) return { ok: false, break: { seq, reason: 'link_mismatch' } }
    if (chainHashFor(row.prev_hash, row.leaf_hash, seq) !== row.chain_hash) {
      return { ok: false, break: { seq, reason: 'chain_mismatch' } }
    }
    expectedPrev = row.chain_hash
  }
  return { ok: true, lastSeq: expectedSeq, lastHash: expectedPrev }
}

/** Sella lo pendiente y firma el punto de control nuevo. Nunca tira. */
export async function sealAuditLedger({ client, signer, limit = 5000 } = {}) {
  if (!client?.rpc) return { status: 'unavailable' }
  const sealed = await client.rpc('audit_ledger_seal', { p_limit: limit })
  if (sealed.error) {
    if (isMissingRelation(sealed.error) || sealed.error.code === 'PGRST202') return { status: 'unavailable' }
    logger.error('audit_ledger.seal_failed', { message: sealed.error.message })
    return { status: 'failed' }
  }
  const head = Array.isArray(sealed.data) ? sealed.data[0] : sealed.data
  const entries = Number(head?.entries ?? 0)
  const result = { status: 'sealed', entries, seq: Number(head?.seq ?? 0), chainHash: head?.chain_hash ?? null }
  if (!entries) return result
  if (!signer?.available) return { ...result, signed: false }
  // Una firma con la clave efímera de desarrollo (servidor local o preview
  // apuntando a esta base) quedaría guardada para siempre —un punto de control
  // firmado no se modifica— y ninguna otra instancia podría verificarla: el
  // libro saldría "alterado" sin que nadie lo tocara. El sello queda sin firma
  // y lo firma después un servidor con PLU_SIGNING_KEYS.
  if (signer.ephemeral) return { ...result, signed: false, skipped: 'ephemeral_key' }
  try {
    const { token } = signer.sign(
      checkpointPayload({ seq: head.seq, chain_hash: head.chain_hash, entries }),
    )
    const stored = await client.rpc('audit_ledger_sign_checkpoint', { p_seq: head.seq, p_token: token })
    if (stored.error) throw stored.error
    return { ...result, signed: true }
  } catch (error) {
    logger.error('audit_ledger.sign_failed', { message: error?.message })
    return { ...result, signed: false }
  }
}

/**
 * Recorre la cadena desde el génesis y verifica hashes, enlaces y firmas de
 * los puntos de control. Para un evento de un día son decenas de miles de
 * filas: se lee de a 1000 y solo se guardan las dos últimas.
 */
export async function verifyAuditLedger({ client, signer, maxRows = 500_000 } = {}) {
  if (!client?.from) return { status: 'unavailable' }
  let prevHash = GENESIS_HASH
  let prevSeq = 0
  for (;;) {
    const page = await client
      .from('audit_ledger')
      .select('seq, body, leaf_hash, prev_hash, chain_hash')
      .not('seq', 'is', null)
      .gt('seq', prevSeq)
      .order('seq', { ascending: true })
      .limit(PAGE_SIZE)
    if (page.error) {
      if (isMissingRelation(page.error)) return { status: 'unavailable' }
      throw page.error
    }
    const rows = page.data ?? []
    if (!rows.length) break
    const checked = verifyLedgerRows(rows, { prevHash, prevSeq })
    if (!checked.ok) return { status: 'broken', verifiedThrough: prevSeq, break: checked.break }
    prevHash = checked.lastHash
    prevSeq = checked.lastSeq
    if (prevSeq >= maxRows) return { status: 'partial', verifiedThrough: prevSeq, lastHash: prevHash }
  }

  const checkpoints = await client
    .from('audit_ledger_checkpoints')
    .select('seq, chain_hash, entries, signature_token')
    .order('seq', { ascending: true })
    .limit(10_000)
  if (checkpoints.error) throw checkpoints.error

  // Cada punto de control tiene que coincidir con la cadena y con su firma, y
  // los puntos de control tienen que cubrir la cadena sin huecos: cada uno
  // sella exactamente las filas siguientes al anterior. Si alguien borra un
  // sello firmado del medio (para reescribir ese tramo y firmarlo de nuevo),
  // el tramo deja de cuadrar.
  const hashBySeq = await checkpointHashes(client, (checkpoints.data ?? []).map((cp) => cp.seq))
  let signed = 0
  let unsigned = 0
  let coveredThrough = 0
  for (const checkpoint of checkpoints.data ?? []) {
    const seq = Number(checkpoint.seq)
    if (seq - Number(checkpoint.entries) !== coveredThrough) {
      return { status: 'broken', verifiedThrough: prevSeq, break: { seq, reason: 'checkpoint_gap' } }
    }
    coveredThrough = seq
    if (hashBySeq.get(seq) !== checkpoint.chain_hash) {
      return { status: 'broken', verifiedThrough: prevSeq, break: { seq, reason: 'checkpoint_mismatch' } }
    }
    if (!checkpoint.signature_token) {
      unsigned += 1
      continue
    }
    // Firmado con una clave de desarrollo (de otro proceso, o de éste): no
    // prueba nada, pero tampoco es una alteración. Cuenta como sin firma —la UI
    // no lo da por íntegro— en vez de "alterado".
    if (isEphemeralToken(checkpoint.signature_token)) {
      unsigned += 1
      continue
    }
    const verdict = signer?.verify?.(checkpoint.signature_token)
    if (!verdict?.ok || !sameCheckpoint(verdict.payload, checkpoint)) {
      return {
        status: 'broken',
        verifiedThrough: prevSeq,
        break: { seq: Number(checkpoint.seq), reason: verdict?.reason === 'unknown_key' ? 'unknown_key' : 'bad_signature' },
      }
    }
    signed += 1
  }

  const pending = await client
    .from('audit_ledger')
    .select('id', { count: 'exact', head: true })
    .is('seq', null)

  return {
    status: 'ok',
    entries: prevSeq,
    lastHash: prevHash,
    checkpoints: { signed, unsigned },
    pending: pending.count ?? 0,
  }
}

/** ¿El token ("v1.<kid>.<payload>.<firma>") lo firmó la clave efímera de desarrollo? */
function isEphemeralToken(token) {
  return String(token ?? '').split('.')[1] === 'dev-ephemeral'
}

async function checkpointHashes(client, seqs) {
  const map = new Map()
  for (let index = 0; index < seqs.length; index += 200) {
    const slice = seqs.slice(index, index + 200)
    const read = await client.from('audit_ledger').select('seq, chain_hash').in('seq', slice)
    if (read.error) throw read.error
    for (const row of read.data ?? []) map.set(Number(row.seq), row.chain_hash)
  }
  return map
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

/**
 * La fila viva contra la versión del libro, mirando sólo las columnas que el
 * libro guardó: una columna agregada después por migración (con default) no
 * puede volver "no coincide" a todos los ingresos históricos.
 */
function sameRecordedRow(recorded, live) {
  if (!recorded || typeof recorded !== 'object' || !live || typeof live !== 'object') return false
  return Object.keys(recorded).every((key) => sameValue(recorded[key], live[key]))
}

/** Columnas que difieren entre dos versiones de la misma fila. */
function changedKeys(before, after) {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])
  return [...keys].filter((key) => !sameValue(before?.[key], after?.[key]))
}

/**
 * Columnas con `ON DELETE SET NULL` en cada fuente (migraciones 20260706030000
 * y 20261125100000). Sólo esas pueden pasar a null por sí solas; vaciar
 * cualquier otra es una edición.
 */
const SET_NULL_COLUMNS = {
  check_in: new Set(['scanned_by_id']),
  scan: new Set(['ticket_id', 'registration_id']),
}

const PAPER_GATE = /^planilla\b/i

/**
 * Updates que no son una edición del registro de puerta:
 *  - la hora de una planilla de contingencia (`staff_set_paper_check_in_time`
 *    cambia sólo `scanned_at` de un ingreso que YA era de puerta "Planilla …");
 *  - el `ON DELETE SET NULL` de una fila referenciada que se borró (cuenta de
 *    staff, entrada o inscripción): sólo esas columnas, y sólo hacia null.
 */
export function isBenignUpdate(before, after, source = 'check_in') {
  const changed = changedKeys(before, after)
  if (!changed.length) return true
  if (
    source === 'check_in' &&
    changed.every((key) => key === 'scanned_at') &&
    PAPER_GATE.test(String(before?.gate ?? '')) &&
    PAPER_GATE.test(String(after?.gate ?? ''))
  ) {
    return true
  }
  const nullable = SET_NULL_COLUMNS[source] ?? new Set()
  return changed.every((key) => nullable.has(key) && before?.[key] != null && after?.[key] == null)
}

/** Igualdad de valores JSON; las fechas se comparan por instante. */
function sameValue(a, b) {
  if (a === b) return true
  if (a == null || b == null) return a == null && b == null
  if (typeof a === 'string' && typeof b === 'string' && ISO_DATE.test(a) && ISO_DATE.test(b)) {
    return new Date(a).getTime() === new Date(b).getTime()
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const key of keys) if (!sameValue(a[key], b[key])) return false
    return true
  }
  return false
}

/**
 * Compara filas vivas (`check_ins`, `checkin_scan_events`) con la última
 * versión sellada en el libro. Puro: recibe lo leído.
 *   sealed   = la fila coincide con lo sellado y su hash es válido;
 *   pending  = registrada en el libro, todavía sin sellar (coincide);
 *   edited   = coincide, pero el libro registra que se editó después de
 *              escribirse (un ingreso o escaneo no se corrige en la puerta);
 *   mismatch = la fila actual no es la que quedó en el libro;
 *   missing  = la fila no figura en el libro (anterior al libro o escrita
 *              con los triggers apagados).
 */
export function compareWithLedger(liveRows, ledgerRows) {
  const versions = new Map()
  for (const entry of ledgerRows) {
    const key = `${entry.source}:${entry.source_id}`
    if (!versions.has(key)) versions.set(key, [])
    versions.get(key).push(entry)
  }
  const latest = new Map()
  for (const [key, list] of versions) {
    list.sort((a, b) => Number(a.id) - Number(b.id))
    latest.set(key, list.at(-1))
  }
  const parse = (entry) => {
    try {
      return JSON.parse(entry.body)
    } catch {
      return null
    }
  }
  const result = {
    checked: 0, sealed: 0, pending: 0, edited: 0, corrected: 0, mismatch: 0, missing: 0, issues: [],
  }
  for (const { source, row } of liveRows) {
    result.checked += 1
    const entry = latest.get(`${source}:${row.id}`)
    if (!entry) {
      result.missing += 1
      continue
    }
    const body = parse(entry)
    const intact =
      sha256Hex(entry.body) === entry.leaf_hash && entry.op !== 'delete' && body && sameRecordedRow(body.row, row)
    if (!intact) {
      result.mismatch += 1
      result.issues.push({ source, ticketId: row.ticket_id ?? null, at: row.scanned_at ?? null })
      continue
    }
    if (entry.seq == null) result.pending += 1
    else result.sealed += 1
    if (entry.op === 'update') {
      // Cada update de la historia, contra su versión anterior: si todos son
      // correcciones de sistema (hora de planilla, staff borrado) no es una
      // edición del registro de puerta.
      const history = versions.get(`${source}:${row.id}`) ?? []
      const benign = history.every((version, index) => {
        if (version.op !== 'update') return true
        const before = index > 0 ? parse(history[index - 1])?.row : null
        const after = parse(version)?.row
        return Boolean(before && after) && isBenignUpdate(before, after, source)
      })
      if (benign) {
        result.corrected += 1
      } else {
        result.edited += 1
        result.issues.push({ source, ticketId: row.ticket_id ?? null, at: row.scanned_at ?? null, edited: true })
      }
    }
  }
  return result
}

/** Lee lo sellado de las filas dadas y lo compara. `null` sin libro. */
export async function ledgerIntegrityFor(client, liveRows) {
  if (!liveRows.length) {
    return { checked: 0, sealed: 0, pending: 0, edited: 0, corrected: 0, mismatch: 0, missing: 0, issues: [] }
  }
  const ledgerRows = []
  for (const source of ['check_in', 'scan']) {
    const ids = liveRows.filter((item) => item.source === source).map((item) => String(item.row.id))
    for (let index = 0; index < ids.length; index += 200) {
      const read = await client
        .from('audit_ledger')
        .select(LEDGER_COLUMNS)
        .eq('source', source)
        .in('source_id', ids.slice(index, index + 200))
      if (read.error) {
        if (isMissingRelation(read.error)) return null
        throw read.error
      }
      ledgerRows.push(...(read.data ?? []))
    }
  }
  return compareWithLedger(liveRows, ledgerRows)
}
