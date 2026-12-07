import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

const mutationHeaders = {
  Origin: 'http://localhost:5173',
  'Content-Type': 'application/json',
  'X-PLU-Request': 'browser',
}

function appWith({ account = null, flags = [] } = {}) {
  const list = vi.fn().mockResolvedValue(flags)
  const mark = vi.fn().mockResolvedValue(undefined)
  const resolveUiFlagsAccount = vi.fn(async (_req, kind) =>
    account && account.kind === kind ? account : null,
  )
  const target = listen(
    createApp({ uiFlagsRepository: { list, mark }, resolveUiFlagsAccount }),
  )
  return { target, list, mark, resolveUiFlagsAccount }
}

describe('/api/ui-flags', () => {
  it('sin sesión responde 200 sin cuenta (no 401: no dispara "sesión vencida")', async () => {
    const { target, list } = appWith()
    try {
      const response = await fetch(`${target.url}/api/ui-flags?kind=athlete`)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ ok: true, account: false, flags: [] })
      expect(list).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('con sesión devuelve solo las marcas conocidas de esa cuenta', async () => {
    const { target, list } = appWith({
      account: { kind: 'staff', id: 'u-1' },
      flags: ['admin_tour', 'algo_viejo'],
    })
    try {
      const response = await fetch(`${target.url}/api/ui-flags?kind=staff`)
      expect(await response.json()).toEqual({ ok: true, account: true, flags: ['admin_tour'] })
      expect(list).toHaveBeenCalledWith({ kind: 'staff', id: 'u-1' })
    } finally {
      await target.close()
    }
  })

  it('cada identidad recuerda lo suyo: el panel no lee la cuenta de atleta', async () => {
    const { target, list } = appWith({ account: { kind: 'athlete', id: 'a-9' } })
    try {
      const response = await fetch(`${target.url}/api/ui-flags?kind=staff`)
      expect(await response.json()).toMatchObject({ account: false })
      expect(list).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('marca un recorrido de la lista cerrada para la cuenta del request', async () => {
    const { target, mark } = appWith({ account: { kind: 'staff', id: 'u-1' } })
    try {
      const response = await fetch(`${target.url}/api/ui-flags/admin_tour?kind=staff`, {
        method: 'POST',
        headers: mutationHeaders,
        body: '{}',
      })
      expect(response.status).toBe(200)
      expect(mark).toHaveBeenCalledWith({ kind: 'staff', id: 'u-1', flag: 'admin_tour' })
    } finally {
      await target.close()
    }
  })

  it('rechaza claves inventadas, identidades inválidas y escrituras sin sesión', async () => {
    const { target, mark } = appWith()
    try {
      const unknown = await fetch(`${target.url}/api/ui-flags/cualquiera?kind=staff`, {
        method: 'POST',
        headers: mutationHeaders,
        body: '{}',
      })
      const badKind = await fetch(`${target.url}/api/ui-flags?kind=root`)
      const anonymous = await fetch(`${target.url}/api/ui-flags/admin_tour?kind=staff`, {
        method: 'POST',
        headers: mutationHeaders,
        body: '{}',
      })
      expect(unknown.status).toBe(400)
      expect(badKind.status).toBe(400)
      expect(anonymous.status).toBe(401)
      expect(mark).not.toHaveBeenCalled()
    } finally {
      await target.close()
    }
  })

  it('el recorrido por rol y versión: solo el rol de la sesión y la versión vigente', async () => {
    const { target, mark } = appWith({
      account: { kind: 'staff', id: 'u-1', roleKey: 'admin_plu_arg' },
    })
    const post = (flag) =>
      fetch(`${target.url}/api/ui-flags/${encodeURIComponent(flag)}?kind=staff`, {
        method: 'POST',
        headers: mutationHeaders,
        body: '{}',
      })
    try {
      expect((await post('tour:admin.admin_plu_arg@1')).status).toBe(200)
      expect(mark).toHaveBeenCalledWith({ kind: 'staff', id: 'u-1', flag: 'tour:admin.admin_plu_arg@1' })
      expect((await post('tour:admin.admin_maximal@1')).status).toBe(400)
      expect((await post('tour:admin.admin_plu_arg@7')).status).toBe(400)
      expect((await post('tour:admin.Admin@1')).status).toBe(400)
      expect(mark).toHaveBeenCalledTimes(1)
    } finally {
      await target.close()
    }
  })

  it('al leer devuelve las marcas de recorrido de cualquier rol de la cuenta', async () => {
    const { target, list } = appWith({
      account: { kind: 'staff', id: 'u-1', roleKey: 'admin_plu_arg' },
      flags: ['admin_tour', 'tour:admin.organizador_evento@1', 'tour:otra_cosa'],
    })
    try {
      const response = await fetch(`${target.url}/api/ui-flags?kind=staff`)
      expect(await response.json()).toEqual({
        ok: true,
        account: true,
        flags: ['admin_tour', 'tour:admin.organizador_evento@1'],
      })
      expect(list).toHaveBeenCalledWith({ kind: 'staff', id: 'u-1' })
    } finally {
      await target.close()
    }
  })
})
