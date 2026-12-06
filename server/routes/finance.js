import { Router } from 'express'
import { z } from 'zod'
import { HttpError } from '../lib/errors.js'
import { requirePermission } from '../middleware/auth.js'
import { staffLimiter } from '../middleware/rateLimit.js'
import { loadEventClosing } from '../modules/finance/eventClosing.js'
import {
  LEDGER_BASE_CURRENCY,
  filterLedgerRows,
  isMissingSchema,
  loadEventTitles,
  loadLedgerRows,
  normalizeCategory,
  previousRange,
  sortLedgerRows,
  summarizeLedger,
} from '../modules/finance/ledgerReport.js'

const entrySchema = z.object({
  occurredOn: z.string().date(),
  // Misma grafía para el mismo rubro: "Logística  " y "Logística" agrupan juntos.
  category: z.string().transform(normalizeCategory).pipe(z.string().min(2).max(80)),
  description: z.string().trim().min(3).max(500),
  amount: z.coerce.number().int().positive().max(100000000),
  eventId: z.string().uuid().nullable().optional(),
  receiptPath: z.string().trim().max(500).optional(),
})
const entryIdSchema = z.string().uuid()
const periodSchema = z
  .object({
    from: z.string().date().default('2000-01-01'),
    to: z.string().date().default('2100-01-01'),
    query: z.string().max(120).optional(),
    compare: z.enum(['previous']).optional(),
  })
  .refine((value) => value.from <= value.to, { message: 'El período está invertido.' })

/** Tope de la carga por lote (pegado desde una planilla). */
const BULK_MAX_ENTRIES = 200
const bulkSchema = z.object({
  entries: z
    .array(entrySchema.extend({ kind: z.enum(['income', 'expense']) }))
    .min(1)
    .max(BULK_MAX_ENTRIES),
})

/**
 * Asientos manuales del libro. Egresos e ingresos comparten contrato y camino
 * auditado (RPC `security definer` + `domain_audit_logs`). Un ingreso manual es
 * dinero sin orden de pago —sponsor, donación, mostrador—: los cobros de
 * atletas y de entradas siguen entrando solo por su ledger de pagos.
 */
const ENTRY_KINDS = {
  expenses: { table: 'financial_expenses', rpc: 'financial_expense', kind: 'expense', label: 'egreso' },
  incomes: { table: 'financial_incomes', rpc: 'financial_income', kind: 'income', label: 'ingreso' },
}

/** Traduce los errores de la RPC (PLU01/PLU02) al status HTTP correcto. */
function rpcHttpError(error, entry) {
  const article = entry.kind === 'expense' ? 'El egreso' : 'El ingreso'
  if (error?.message?.includes('PLU02')) return new HttpError(404, `${article} no existe.`)
  return new Error(error?.message ?? `Error al operar el ${entry.label}.`)
}

// 424 y no 5xx: el `errorHandler` global reemplaza el mensaje de cualquier 5xx
// por "Error interno", y acá el texto es justamente lo que el operador necesita.
function missingSchemaError() {
  return new HttpError(
    424,
    'Los ingresos manuales todavía no están habilitados: falta aplicar la migración financial_incomes.',
  )
}

export function createFinanceRoutes({ getPrisma, getSupabaseAdmin }) {
  const router = Router()
  const prisma = getPrisma()
  const read = requirePermission('admin.payments.read', { prisma })
  const write = requirePermission('admin.payments.approve', { prisma })
  const client = () => {
    const value = getSupabaseAdmin?.()
    if (!value) throw new HttpError(503, 'Supabase Admin no está configurado.')
    return value
  }
  /**
   * Libro del período. `totals` es la moneda base (pesos); `totalsByCurrency`
   * trae cada moneda por separado. `byMonth` y `byEvent` son el resultado en
   * pesos. Con `compare=previous` suma `previous`: los totales del período
   * anterior del mismo largo, con la misma búsqueda.
   */
  router.get('/', ...read, staffLimiter, async (req, res, next) => {
    try {
      const period = periodSchema.safeParse(req.query)
      if (!period.success) throw new HttpError(400, 'Período inválido.')
      const { from, to, query, compare } = period.data
      const ledger = await loadLedgerRows(client(), { from, to })
      for (const warning of ledger.warnings) {
        console.warn(`[finance] fuente ${warning} ausente: el libro sigue sin ella.`)
      }
      const rows = sortLedgerRows(filterLedgerRows(ledger.rows, query))
      const eventTitles = await loadEventTitles(client(), rows)
      const summary = summarizeLedger(rows, eventTitles)

      let previous = null
      if (compare === 'previous' && from > '2000-01-01') {
        const range = previousRange(from, to)
        const prior = await loadLedgerRows(client(), range)
        const priorSummary = summarizeLedger(filterLedgerRows(prior.rows, query))
        previous = { ...range, totals: priorSummary.totals }
      }

      res.json({
        rows,
        totals: summary.totals,
        totalsByCurrency: summary.totalsByCurrency,
        baseCurrency: LEDGER_BASE_CURRENCY,
        byMonth: summary.byMonth,
        byEvent: summary.byEvent,
        eventTitles,
        previous,
        warnings: ledger.warnings,
      })
    } catch (e) {
      next(e)
    }
  })

  /**
   * Rubros ya usados en asientos manuales, de cualquier período: alimentan las
   * sugerencias al cargar. Se agrupan sin distinguir mayúsculas y se devuelve
   * la grafía más usada de cada uno.
   */
  router.get('/categories', ...read, staffLimiter, async (_req, res, next) => {
    try {
      const reads = await Promise.all(
        ['financial_expenses', 'financial_incomes'].map((table) =>
          client().from(table).select('category').limit(5000),
        ),
      )
      const counts = new Map()
      reads.forEach((result, index) => {
        if (result.error) {
          if (index === 1 && isMissingSchema(result.error)) return
          throw new Error(result.error.message)
        }
        const kind = index === 0 ? 'expense' : 'income'
        for (const { category } of result.data ?? []) {
          const label = normalizeCategory(category)
          if (!label) continue
          const key = `${kind}:${label.toLocaleLowerCase('es')}`
          const entry = counts.get(key) ?? { kind, spellings: new Map(), count: 0 }
          entry.count += 1
          entry.spellings.set(label, (entry.spellings.get(label) ?? 0) + 1)
          counts.set(key, entry)
        }
      })
      const categories = [...counts.values()]
        .map((entry) => ({
          kind: entry.kind,
          category: [...entry.spellings].sort((a, b) => b[1] - a[1])[0][0],
          count: entry.count,
        }))
        .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category, 'es'))
      res.json({ categories })
    } catch (e) {
      next(e)
    }
  })

  /** Cierre de un evento: participación, cobros, egresos y resultado. */
  router.get('/events/:eventId/closing', ...read, staffLimiter, async (req, res, next) => {
    try {
      const id = entryIdSchema.safeParse(req.params.eventId)
      if (!id.success) throw new HttpError(400, 'Evento inválido.')
      const closing = await loadEventClosing(client(), id.data)
      if (!closing) throw new HttpError(404, 'El evento no existe.')
      res.json(closing)
    } catch (e) {
      next(e)
    }
  })

  /**
   * Carga por lote (pegado desde Excel). Se valida TODO el lote antes de
   * escribir, así una fila mala no deja la mitad cargada por un error de
   * formato. Cada fila pasa por la misma RPC auditada que el alta individual;
   * si la base falla a mitad de camino, el mensaje dice cuántas quedaron.
   */
  router.post('/entries/bulk', ...write, staffLimiter, async (req, res, next) => {
    try {
      const parsed = bulkSchema.safeParse(req.body)
      if (!parsed.success) throw new HttpError(400, 'Datos de movimientos inválidos.')
      const entries = parsed.data.entries
      let created = 0
      for (const { kind, ...data } of entries) {
        const entry = kind === 'income' ? ENTRY_KINDS.incomes : ENTRY_KINDS.expenses
        const { error } = await client().rpc(`create_${entry.rpc}`, {
          p_occurred_on: data.occurredOn,
          p_category: data.category,
          p_description: data.description,
          p_amount: data.amount,
          p_event_id: data.eventId ?? null,
          p_receipt_path: data.receiptPath ?? null,
          p_actor_id: req.auth.user.id,
        })
        if (error) {
          if (isMissingSchema(error)) throw missingSchemaError()
          console.error('[finance] carga por lote interrumpida:', error.message)
          throw new HttpError(
            424,
            `Se cargaron ${created} de ${entries.length} movimientos. Revisá el libro y reintentá con el resto.`,
          )
        }
        created += 1
      }
      res.status(201).json({ created })
    } catch (e) {
      next(e)
    }
  })

  for (const [path, entry] of Object.entries(ENTRY_KINDS)) {
    const invalid = `Datos de ${entry.label} inválidos.`
    const rpcArgs = (data, actorId) => ({
      p_occurred_on: data.occurredOn,
      p_category: data.category,
      p_description: data.description,
      p_amount: data.amount,
      p_event_id: data.eventId ?? null,
      p_receipt_path: data.receiptPath ?? null,
      p_actor_id: actorId,
    })

    router.post(`/${path}`, ...write, staffLimiter, async (req, res, next) => {
      try {
        const parsed = entrySchema.safeParse(req.body)
        if (!parsed.success) throw new HttpError(400, invalid)
        const { data, error } = await client().rpc(
          `create_${entry.rpc}`,
          rpcArgs(parsed.data, req.auth.user.id),
        )
        if (error) throw isMissingSchema(error) ? missingSchemaError() : new Error(error.message)
        res.status(201).json({ [entry.kind]: data })
      } catch (e) {
        next(e)
      }
    })
    router.patch(`/${path}/:id`, ...write, staffLimiter, async (req, res, next) => {
      try {
        const id = entryIdSchema.safeParse(req.params.id)
        if (!id.success) throw new HttpError(400, `Identificador de ${entry.label} inválido.`)
        const parsed = entrySchema.safeParse(req.body)
        if (!parsed.success) throw new HttpError(400, invalid)
        const { data, error } = await client().rpc(`update_${entry.rpc}`, {
          p_id: id.data,
          ...rpcArgs(parsed.data, req.auth.user.id),
        })
        if (error) throw isMissingSchema(error) ? missingSchemaError() : rpcHttpError(error, entry)
        res.json({ [entry.kind]: data })
      } catch (e) {
        next(e)
      }
    })
    router.delete(`/${path}/:id`, ...write, staffLimiter, async (req, res, next) => {
      try {
        const id = entryIdSchema.safeParse(req.params.id)
        if (!id.success) throw new HttpError(400, `Identificador de ${entry.label} inválido.`)
        const { error } = await client().rpc(`delete_${entry.rpc}`, {
          p_id: id.data,
          p_actor_id: req.auth.user.id,
        })
        if (error) throw isMissingSchema(error) ? missingSchemaError() : rpcHttpError(error, entry)
        res.status(204).end()
      } catch (e) {
        next(e)
      }
    })
  }
  return router
}
