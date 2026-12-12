import { describe, expect, it, vi } from 'vitest'
import { errorHandler } from '../server/lib/errors.js'
import { isTransientPrismaError, withPrismaRetry } from '../server/lib/prismaTransient.js'

function prismaError(code, name = 'PrismaClientKnownRequestError') {
  const error = new Error(`falla ${code}`)
  error.name = name
  error.code = code
  return error
}

const noWait = () => Promise.resolve()

describe('fallas transitorias de Prisma', () => {
  it.each(['P1001', 'P1002', 'P2024'])('%s es transitoria (la consulta no corrió)', (code) => {
    expect(isTransientPrismaError(prismaError(code))).toBe(true)
  })

  it('el cliente que no arrancó también', () => {
    expect(isTransientPrismaError(Object.assign(new Error('x'), { name: 'PrismaClientInitializationError' }))).toBe(true)
  })

  it.each(['P2002', 'P2025', 'P1008'])('%s no se reintenta', (code) => {
    expect(isTransientPrismaError(prismaError(code))).toBe(false)
  })

  it('reintenta hasta que la base responde', async () => {
    const operation = vi
      .fn()
      .mockRejectedValueOnce(prismaError('P2024'))
      .mockRejectedValueOnce(prismaError('P1001'))
      .mockResolvedValue({ id: 'u1' })
    await expect(withPrismaRetry(operation, { sleep: noWait })).resolves.toEqual({ id: 'u1' })
    expect(operation).toHaveBeenCalledTimes(3)
  })

  it('un error de negocio no se repite', async () => {
    const operation = vi.fn().mockRejectedValue(prismaError('P2002'))
    await expect(withPrismaRetry(operation, { sleep: noWait })).rejects.toThrow('falla P2002')
    expect(operation).toHaveBeenCalledTimes(1)
  })

  it('agotados los reintentos, devuelve la falla', async () => {
    const operation = vi.fn().mockRejectedValue(prismaError('P2024'))
    await expect(withPrismaRetry(operation, { sleep: noWait })).rejects.toThrow('falla P2024')
    expect(operation).toHaveBeenCalledTimes(3)
  })
})

function respond(err) {
  const res = { statusCode: 0, body: null }
  res.status = (code) => ((res.statusCode = code), res)
  res.json = (body) => ((res.body = body), res)
  errorHandler(err, { path: '/api/auth/login', method: 'POST', requestId: 'req-1' }, res, () => {})
  return res
}

describe('errorHandler ante la base sin responder', () => {
  it('responde 503 con un mensaje que se entiende, no "Error interno"', () => {
    const res = respond(prismaError('P2024'))
    expect(res.statusCode).toBe(503)
    expect(res.body).toMatchObject({ code: 'db_busy', requestId: 'req-1' })
    expect(res.body.error).toMatch(/Probá de nuevo/)
  })

  it('cualquier otra falla sigue siendo 500 opaco', () => {
    const res = respond(new Error('se rompió algo'))
    expect(res.statusCode).toBe(500)
    expect(res.body.error).toBe('Error interno')
  })
})
