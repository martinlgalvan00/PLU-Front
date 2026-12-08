import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createDocumentSigner } from '../server/lib/documentSigning.js'
import {
  GENESIS_HASH,
  chainHashFor,
  checkpointPayload,
  compareWithLedger,
  isBenignUpdate,
  sealAuditLedger,
  sha256Hex,
  verifyAuditLedger,
  verifyLedgerRows,
} from '../server/modules/audit/auditLedger.js'

/**
 * El libro encadenado: cambiar una fila, recalcular su hash o reescribir la
 * cadena entera tiene que notarse. Las filas se arman igual que el sellado de
 * la base (sha256(prev:leaf:seq)).
 */

function buildChain(bodies) {
  let prev = GENESIS_HASH
  return bodies.map((body, index) => {
    const seq = index + 1
    const leaf = sha256Hex(body)
    const chain = chainHashFor(prev, leaf, seq)
    const row = { id: seq, seq, body, leaf_hash: leaf, prev_hash: prev, chain_hash: chain }
    prev = chain
    return row
  })
}

const scanBody = (id, outcome = 'accepted') =>
  JSON.stringify({ v: 1, source: 'scan', op: 'insert', row: { id, ticket_id: 't1', outcome, scanned_at: '2026-12-12T12:00:00+00:00' } })

describe('verifyLedgerRows', () => {
  it('una cadena intacta verifica', () => {
    const rows = buildChain([scanBody('a'), scanBody('b'), scanBody('c')])
    expect(verifyLedgerRows(rows)).toEqual({ ok: true, lastSeq: 3, lastHash: rows[2].chain_hash })
  })

  it('cambiar el contenido de una fila rompe su hash', () => {
    const rows = buildChain([scanBody('a'), scanBody('b')])
    rows[1] = { ...rows[1], body: scanBody('b', 'rejected') }
    expect(verifyLedgerRows(rows).break).toEqual({ seq: 2, reason: 'leaf_mismatch' })
  })

  it('recalcular el hash de la fila editada rompe el enlace', () => {
    const rows = buildChain([scanBody('a'), scanBody('b'), scanBody('c')])
    const forged = scanBody('b', 'rejected')
    const leaf = sha256Hex(forged)
    rows[1] = { ...rows[1], body: forged, leaf_hash: leaf, chain_hash: chainHashFor(rows[1].prev_hash, leaf, 2) }
    expect(verifyLedgerRows(rows).break).toEqual({ seq: 3, reason: 'link_mismatch' })
  })

  it('borrar una fila deja un hueco', () => {
    const rows = buildChain([scanBody('a'), scanBody('b'), scanBody('c')])
    expect(verifyLedgerRows([rows[0], rows[2]]).break).toEqual({ seq: 3, reason: 'gap', expectedSeq: 2 })
  })
})

/** Firmador con clave propia (como producción), no la efímera de desarrollo. */
function keyedSigner(kid) {
  const { privateKey } = generateKeyPairSync('ed25519')
  const privatePem = privateKey.export({ format: 'pem', type: 'pkcs8' })
  return createDocumentSigner({
    NODE_ENV: 'production',
    PLU_SIGNING_KEYS: JSON.stringify({ activeKid: kid, keys: { [kid]: { privatePem } } }),
  })
}

function fakeClient({ rows, checkpoints }) {
  function query(table) {
    const state = { filters: [] }
    const builder = {
      select: () => builder,
      not: () => builder,
      is: () => builder,
      in: (column, values) => {
        state.in = values
        return builder
      },
      gt: (column, value) => {
        state.gt = value
        return builder
      },
      order: () => builder,
      limit: () => builder,
      then(resolve, reject) {
        let data
        if (table === 'audit_ledger_checkpoints') data = checkpoints
        else if (state.in) data = rows.filter((row) => state.in.includes(row.seq))
        else data = rows.filter((row) => row.seq > (state.gt ?? 0))
        return Promise.resolve({ data, error: null, count: 0 }).then(resolve, reject)
      },
    }
    return builder
  }
  return { from: (table) => query(table) }
}

describe('verifyAuditLedger', () => {
  const signer = keyedSigner('k2026a')
  const otherSigner = keyedSigner('k2026a')

  it('cadena y punto de control firmados: ok', async () => {
    const rows = buildChain([scanBody('a'), scanBody('b')])
    const checkpoint = { seq: 2, chain_hash: rows[1].chain_hash, entries: 2 }
    checkpoint.signature_token = signer.sign(checkpointPayload(checkpoint)).token
    const verdict = await verifyAuditLedger({ client: fakeClient({ rows, checkpoints: [checkpoint] }), signer })
    expect(verdict).toMatchObject({ status: 'ok', entries: 2, checkpoints: { signed: 1, unsigned: 0 } })
  })

  it('reescribir toda la cadena no coincide con el punto de control firmado', async () => {
    const original = buildChain([scanBody('a'), scanBody('b')])
    const checkpoint = { seq: 2, chain_hash: original[1].chain_hash, entries: 2 }
    checkpoint.signature_token = signer.sign(checkpointPayload(checkpoint)).token
    // Cadena recalculada de punta a punta con un escaneo cambiado: es
    // internamente válida, pero su último hash ya no es el firmado.
    const rewritten = buildChain([scanBody('a'), scanBody('b', 'rejected')])
    const verdict = await verifyAuditLedger({ client: fakeClient({ rows: rewritten, checkpoints: [checkpoint] }), signer })
    expect(verdict).toMatchObject({ status: 'broken', break: { seq: 2, reason: 'checkpoint_mismatch' } })
  })

  it('un punto de control firmado con otra clave no se acepta', async () => {
    const rows = buildChain([scanBody('a')])
    const checkpoint = { seq: 1, chain_hash: rows[0].chain_hash, entries: 1 }
    checkpoint.signature_token = otherSigner.sign(checkpointPayload(checkpoint)).token
    const verdict = await verifyAuditLedger({ client: fakeClient({ rows, checkpoints: [checkpoint] }), signer })
    expect(verdict.status).toBe('broken')
    expect(verdict.break.reason).toBe('bad_signature')
  })
})

describe('auditoría de la fase 05: sellos', () => {
  const signer = keyedSigner('k2026a')

  it('con la clave efímera de desarrollo no firma (la firma quedaría para siempre)', async () => {
    const calls = []
    const client = {
      rpc: async (name, args) => {
        calls.push(name)
        if (name === 'audit_ledger_seal') return { data: [{ seq: 3, chain_hash: 'a'.repeat(64), entries: 3 }], error: null }
        return { data: true, error: null }
      },
    }
    const ephemeral = createDocumentSigner({ NODE_ENV: 'development' })
    expect(ephemeral.ephemeral).toBe(true)
    const result = await sealAuditLedger({ client, signer: ephemeral })
    expect(result).toMatchObject({ status: 'sealed', signed: false, skipped: 'ephemeral_key' })
    expect(calls).toEqual(['audit_ledger_seal'])
  })

  it('un sello firmado borrado del medio deja un hueco entre puntos de control', async () => {
    const rows = buildChain([scanBody('a'), scanBody('b'), scanBody('c')])
    // Quedan sólo el sello de 1 fila (seq 1) y el de seq 3 que dice cubrir 1
    // fila: la fila 2 quedó fuera de todo sello firmado.
    const first = { seq: 1, chain_hash: rows[0].chain_hash, entries: 1 }
    const last = { seq: 3, chain_hash: rows[2].chain_hash, entries: 1 }
    for (const cp of [first, last]) cp.signature_token = signer.sign(checkpointPayload(cp)).token
    const verdict = await verifyAuditLedger({ client: fakeClient({ rows, checkpoints: [first, last] }), signer })
    expect(verdict).toMatchObject({ status: 'broken', break: { seq: 3, reason: 'checkpoint_gap' } })
  })

  it('un sello firmado con la clave de desarrollo no se informa como alteración', async () => {
    const rows = buildChain([scanBody('a')])
    const checkpoint = { seq: 1, chain_hash: rows[0].chain_hash, entries: 1 }
    const ephemeral = createDocumentSigner({ NODE_ENV: 'development' })
    checkpoint.signature_token = ephemeral.sign(checkpointPayload(checkpoint)).token
    const verdict = await verifyAuditLedger({ client: fakeClient({ rows, checkpoints: [checkpoint] }), signer })
    expect(verdict).toMatchObject({ status: 'ok', checkpoints: { signed: 0, unsigned: 1 } })
  })
})

describe('compareWithLedger', () => {
  const live = { id: 'ci-1', ticket_id: 't1', gate: 'Puerta A', scanned_at: '2026-12-12T12:04:00.000Z' }
  const body = JSON.stringify({ v: 1, source: 'check_in', op: 'insert', row: { ...live, scanned_at: '2026-12-12T12:04:00+00:00' } })
  const entry = { id: 1, source: 'check_in', source_id: 'ci-1', op: 'insert', body, leaf_hash: sha256Hex(body), seq: 5 }

  it('la fila viva coincide con lo sellado (las fechas se comparan por instante)', () => {
    expect(compareWithLedger([{ source: 'check_in', row: live }], [entry])).toMatchObject({ sealed: 1, mismatch: 0 })
  })

  it('un ingreso editado en la tabla se marca', () => {
    const result = compareWithLedger([{ source: 'check_in', row: { ...live, gate: 'Puerta B' } }], [entry])
    expect(result).toMatchObject({ mismatch: 1, sealed: 0 })
    expect(result.issues).toEqual([{ source: 'check_in', ticketId: 't1', at: live.scanned_at }])
  })

  it('una edición registrada por el libro cierra con la última versión y se marca como editada', () => {
    const editedRow = { ...live, gate: 'Puerta B' }
    const editedBody = JSON.stringify({ v: 1, source: 'check_in', op: 'update', row: editedRow })
    const update = { ...entry, id: 2, op: 'update', body: editedBody, leaf_hash: sha256Hex(editedBody), seq: null }
    // Coincide con el libro, pero queda marcado: un ingreso no se corrige.
    expect(compareWithLedger([{ source: 'check_in', row: editedRow }], [entry, update])).toMatchObject({
      pending: 1,
      edited: 1,
      mismatch: 0,
    })
  })

  it('una columna agregada después (con default) no vuelve "no coincide" lo histórico', () => {
    const withNewColumn = { ...live, access_window_key: 'event_day:2026-12-12' }
    expect(compareWithLedger([{ source: 'check_in', row: withNewColumn }], [entry])).toMatchObject({
      sealed: 1,
      mismatch: 0,
    })
  })

  it('la hora de una planilla de contingencia es una corrección, no una edición', () => {
    const paper = { ...live, gate: 'Planilla P-04' }
    const insertBody = JSON.stringify({ v: 1, source: 'check_in', op: 'insert', row: paper })
    const fixed = { ...paper, scanned_at: '2026-12-12T11:40:00.000Z' }
    const updateBody = JSON.stringify({ v: 1, source: 'check_in', op: 'update', row: fixed })
    const ledger = [
      { ...entry, body: insertBody, leaf_hash: sha256Hex(insertBody) },
      { ...entry, id: 2, op: 'update', body: updateBody, leaf_hash: sha256Hex(updateBody), seq: 6 },
    ]
    expect(compareWithLedger([{ source: 'check_in', row: fixed }], ledger)).toMatchObject({
      sealed: 1,
      corrected: 1,
      edited: 0,
    })
  })

  it('sólo las columnas con ON DELETE SET NULL pueden vaciarse sin ser edición', () => {
    const row = { id: 'ci-1', ticket_id: 't1', scanned_by_id: 'u1', gate: 'Puerta A' }
    expect(isBenignUpdate(row, { ...row, scanned_by_id: null }, 'check_in')).toBe(true)
    // Vaciar el ticket de un ingreso para "despegarlo" de la entrada es editar.
    expect(isBenignUpdate(row, { ...row, ticket_id: null }, 'check_in')).toBe(false)
    expect(isBenignUpdate(row, { ...row, ticket_id: null }, 'scan')).toBe(true)
    // Mover la hora de un ingreso escaneado (no de planilla) es editar.
    expect(isBenignUpdate(row, { ...row, scanned_at: '2026-12-12T08:00:00Z' }, 'check_in')).toBe(false)
    // Y pasar un escaneo a "Planilla" para moverle la hora, también.
    expect(isBenignUpdate(row, { ...row, gate: 'Planilla 1', scanned_at: 'x' }, 'check_in')).toBe(false)
  })

  it('una fila que no está en el libro cuenta como faltante', () => {
    expect(compareWithLedger([{ source: 'scan', row: { id: 's-9' } }], [])).toMatchObject({ missing: 1 })
  })
})
