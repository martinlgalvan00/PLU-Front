import { Router } from 'express'
import { ADMIN_TOURS_VERSION, parseAdminTourFlag } from '../../shared/uiTours.js'
import { HttpError } from '../lib/errors.js'
import { publicReadLimiter, publicWriteLimiter } from '../middleware/rateLimit.js'
import { requireAthleteSession } from '../services/athleteSessionService.js'
import { readSessionFromRequest } from '../services/sessionService.js'

/**
 * Recorridos que se abren solos una sola vez por cuenta (ver la migración
 * 20271214100000_account_ui_flags). Lista cerrada: el cliente no puede
 * inventar claves.
 */
export const UI_FLAGS = Object.freeze(['admin_tour', 'home_guide', 'assist_orientation'])

/**
 * Además de la lista cerrada, el recorrido del panel por rol y versión
 * (`tour:admin.<rol>@<versión>`, shared/uiTours.js). Al leer se devuelven las
 * de cualquier rol o versión (son de la cuenta); al escribir, solo la del rol
 * de la sesión y la versión vigente, así el cliente no puede inventar claves.
 */
function isKnownFlag(flag) {
  return UI_FLAGS.includes(flag) || parseAdminTourFlag(flag) !== null
}

function canWriteFlag(flag, account) {
  if (UI_FLAGS.includes(flag)) return true
  const tour = parseAdminTourFlag(flag)
  return (
    tour !== null &&
    account.kind === 'staff' &&
    tour.version === ADMIN_TOURS_VERSION &&
    tour.roleKey === account.roleKey
  )
}

const ACCOUNT_KINDS = Object.freeze(['staff', 'athlete'])
const TABLE = 'account_ui_flags'

function createUiFlagsRepository({ getSupabaseAdmin }) {
  const client = () => {
    const supabase = getSupabaseAdmin?.()
    if (!supabase) throw new HttpError(503, 'Preferencias de recorrido no disponibles.')
    return supabase
  }

  return {
    async list({ kind, id }) {
      const { data, error } = await client()
        .from(TABLE)
        .select('flag')
        .eq('account_kind', kind)
        .eq('account_id', id)
      if (error) throw new HttpError(503, 'No se pudieron leer los recorridos vistos.')
      return (data ?? []).map((row) => row.flag)
    },

    async mark({ kind, id, flag }) {
      const { error } = await client()
        .from(TABLE)
        .upsert(
          { account_kind: kind, account_id: id, flag },
          { onConflict: 'account_kind,account_id,flag', ignoreDuplicates: true },
        )
      if (error) throw new HttpError(503, 'No se pudo guardar el recorrido visto.')
    },
  }
}

/**
 * La cuenta del request, según la identidad que pide el cliente: el panel
 * pregunta por `staff` y el sitio público por `athlete`. Una persona puede tener
 * las dos sesiones abiertas a la vez y cada una recuerda lo suyo.
 */
function createAccountResolver({ getPrisma, getSupabaseAdmin }) {
  return async function resolveAccount(req, kind) {
    if (kind === 'staff') {
      const session = await readSessionFromRequest({ prisma: getPrisma?.(), req })
      const user = session?.user
      if (!user?.id) return null
      return { kind, id: String(user.id), roleKey: user.accessRole?.key ?? user.role ?? null }
    }
    try {
      const session = await requireAthleteSession({ client: getSupabaseAdmin?.(), req })
      return session?.athleteId ? { kind, id: String(session.athleteId) } : null
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) return null
      throw error
    }
  }
}

function readKind(req) {
  const kind = String(req.query?.kind ?? '')
  if (!ACCOUNT_KINDS.includes(kind)) {
    throw new HttpError(400, 'Identidad de cuenta inválida.', { code: 'ui_flags_kind' })
  }
  return kind
}

export function createUiFlagsRoutes(deps = {}) {
  const router = Router()
  const repository =
    deps.uiFlagsRepository ?? createUiFlagsRepository({ getSupabaseAdmin: deps.getSupabaseAdmin })
  const resolveAccount =
    deps.resolveUiFlagsAccount ??
    createAccountResolver({ getPrisma: deps.getPrisma, getSupabaseAdmin: deps.getSupabaseAdmin })

  async function requireAccount(req) {
    const account = await resolveAccount(req, readKind(req))
    if (!account) throw new HttpError(401, 'No autenticado.')
    return account
  }

  // Sin sesión responde 200 con `account: false`, no 401: el sitio público
  // pregunta también por visitantes, y un 401 dispararía el aviso global de
  // "sesión vencida" del cliente (src/lib/api.js).
  router.get('/', publicReadLimiter, async (req, res, next) => {
    try {
      const account = await resolveAccount(req, readKind(req))
      if (!account) {
        res.json({ ok: true, account: false, flags: [] })
        return
      }
      const flags = await repository.list({ kind: account.kind, id: account.id })
      res.json({
        ok: true,
        account: true,
        flags: flags.filter(isKnownFlag),
      })
    } catch (error) {
      next(error)
    }
  })

  router.post('/:flag', publicWriteLimiter, async (req, res, next) => {
    try {
      const flag = String(req.params.flag ?? '')
      if (!isKnownFlag(flag)) {
        throw new HttpError(400, 'Recorrido desconocido.', { code: 'ui_flags_flag' })
      }
      const account = await requireAccount(req)
      if (!canWriteFlag(flag, account)) {
        throw new HttpError(400, 'Recorrido desconocido.', { code: 'ui_flags_flag' })
      }
      await repository.mark({ kind: account.kind, id: account.id, flag })
      res.json({ ok: true })
    } catch (error) {
      next(error)
    }
  })

  return router
}
