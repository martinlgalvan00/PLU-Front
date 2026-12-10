/**
 * Cliente de Supabase que sólo puede LEER. Envuelve al de service_role para
 * auditar la base real sin ningún riesgo de escribirla. Dos cerrojos:
 *
 *   1. En el cliente: cualquier insert, update, upsert o delete tira antes de
 *      salir, y sólo se pueden llamar las funciones de la lista (revisadas en
 *      sus migraciones: ninguna escribe, ni ellas ni lo que llaman).
 *   2. En la base: todo viaja por GET, y PostgREST corre cada GET dentro de
 *      una transacción READ ONLY. Los select ya son GET; las funciones se
 *      fuerzan con `{ get: true }`. Si una función escribiera, Postgres la
 *      rechazaría ("cannot execute ... in a read-only transaction").
 */

export const READ_ONLY_RPCS = Object.freeze([
  'staff_get_event_checkin_allowlist',
  'staff_get_membership_by_code_or_token',
  'staff_registration_door_window',
])

const WRITE_METHODS = new Set(['insert', 'upsert', 'update', 'delete'])

export class ReadOnlyViolation extends Error {
  constructor(what) {
    super(`Auditoría de solo lectura: se bloqueó ${what}.`)
    this.name = 'ReadOnlyViolation'
  }
}

export function readOnlySupabase(client, { allowedRpcs = READ_ONLY_RPCS } = {}) {
  const rpcs = new Set(allowedRpcs)
  return {
    from(table) {
      const builder = client.from(table)
      return new Proxy(builder, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && WRITE_METHODS.has(prop)) {
            return () => {
              throw new ReadOnlyViolation(`${prop} en ${table}`)
            }
          }
          const value = Reflect.get(target, prop, receiver)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
    rpc(name, params, options) {
      if (!rpcs.has(name)) throw new ReadOnlyViolation(`la función ${name}`)
      // GET: PostgREST la corre en una transacción de solo lectura.
      return client.rpc(name, params, { ...options, get: true })
    },
  }
}
