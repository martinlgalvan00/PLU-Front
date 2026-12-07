import { describe, expect, it } from 'vitest'
import { createDocumentSigner } from '../server/lib/documentSigning.js'
import {
  GENESIS_HASH,
  chainHashFor,
  checkpointPayload,
  compareWithLedger,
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
  const signer = createDocumentSigner({ NODE_ENV: 'test' })
  const otherSigner = createDocumentSigner({ NODE_ENV: 'test' })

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

  it('una fila que no está en el libro cuenta como faltante', () => {
    expect(compareWithLedger([{ source: 'scan', row: { id: 's-9' } }], [])).toMatchObject({ missing: 1 })
  })
})
