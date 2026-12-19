// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('clientErrorReporter', () => {
  let reporter
  let fetchMock

  beforeEach(async () => {
    vi.resetModules()
    vi.stubEnv('DEV', false)
    vi.stubEnv('MODE', 'production')
    fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })))
    vi.stubGlobal('fetch', fetchMock)
    reporter = await import('../src/lib/clientErrorReporter.js')
    reporter.__resetClientErrorReporter()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  const bodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))

  it('arma el reporte con la lista cerrada de campos y solo marcos de /assets/', () => {
    const error = new TypeError('Cannot read properties of undefined')
    error.stack = 'TypeError: x\n    at a (https://x.ar/assets/index-AbC123.js:1:200)\n    at b (chrome-extension://foo/bar.js:1:1)'
    const report = reporter.buildClientErrorReport(error, { kind: 'render', view: 'account' })
    expect(Object.keys(report).sort()).toEqual(
      ['frames', 'kind', 'message', 'name', 'online', 'route', 'swControlled', 'view'].sort(),
    )
    expect(report.frames).toEqual(['/assets/index-AbC123.js:1:200'])
  })

  it('manda con el header de navegador, sin cookies y con keepalive', () => {
    reporter.reportClientError(new Error('boom'), { action: 'credential-download' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/client-errors')
    expect(init.headers['X-PLU-Request']).toBe('browser')
    expect(init.credentials).toBe('omit')
    expect(init.keepalive).toBe(true)
    expect(bodies()[0]).toMatchObject({ kind: 'action', action: 'credential-download', message: 'boom' })
  })

  it('no repite la misma huella y respeta el tope por página', () => {
    for (let i = 0; i < 3; i += 1) reporter.reportClientError(new Error('igual'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    for (let i = 0; i < 20; i += 1) reporter.reportClientError(new Error(`distinto ${i}`))
    expect(fetchMock).toHaveBeenCalledTimes(10)
  })

  it('ignora AbortError y los 4xx de la API en promesas sin atrapar', () => {
    reporter.installClientErrorReporter()
    const fire = (reason) => {
      const event = new Event('unhandledrejection')
      event.reason = reason
      window.dispatchEvent(event)
    }
    fire(Object.assign(new Error('x'), { name: 'AbortError' }))
    fire(Object.assign(new Error('No autorizado'), { name: 'ApiError', status: 401 }))
    expect(fetchMock).not.toHaveBeenCalled()
    fire(new Error('real'))
    expect(bodies()[0]).toMatchObject({ kind: 'rejection', message: 'real' })
  })

  it('sin señal guarda y manda al volver la conexión', () => {
    reporter.installClientErrorReporter()
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    reporter.reportClientError(new Error('sin señal'))
    expect(fetchMock).not.toHaveBeenCalled()
    onLine.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    expect(bodies()[0]).toMatchObject({ message: 'sin señal' })
  })

  it('nunca tira aunque fetch explote', () => {
    fetchMock.mockImplementation(() => {
      throw new Error('fetch roto')
    })
    expect(() => reporter.reportClientError(new Error('x'))).not.toThrow()
  })
})

describe('clientErrorReporter: chunks de una versión vieja', () => {
  let reporter
  let stale
  let fetchMock
  let deployed

  beforeEach(async () => {
    vi.resetModules()
    vi.stubEnv('DEV', false)
    vi.stubEnv('MODE', 'production')
    vi.stubEnv('VITE_PLU_BUILD_ID', 'build-viejo')
    deployed = 'build-nuevo'
    fetchMock = vi.fn((url) =>
      String(url).startsWith('/version.json')
        ? Promise.resolve(Response.json({ build: deployed }))
        : Promise.resolve(new Response(null, { status: 204 })),
    )
    vi.stubGlobal('fetch', fetchMock)
    reporter = await import('../src/lib/clientErrorReporter.js')
    stale = await import('../src/lib/staleChunkReload.js')
    reporter.__resetClientErrorReporter()
    stale.__resetStaleChunkReload()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  const reports = () =>
    fetchMock.mock.calls
      .filter(([url]) => url === '/api/client-errors')
      .map(([, init]) => JSON.parse(init.body))
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('no reporta un módulo que no bajó si el deploy en el aire es otro', async () => {
    reporter.reportClientError(
      new TypeError('Failed to fetch dynamically imported module: /assets/Seccion-viejo.js'),
    )
    reporter.reportClientError({ name: 'ResourceLoadError', message: 'No bajó X.js' }, { kind: 'chunk' })
    await settle()
    expect(reports()).toEqual([])
    // Una sola lectura de /version.json para los dos.
    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/version.json'))).toHaveLength(1)
  })

  it('sí lo reporta si la pestaña corre la versión en el aire (falla real)', async () => {
    deployed = 'build-viejo'
    reporter.reportClientError({ name: 'ResourceLoadError', message: 'No bajó X.js' }, { kind: 'chunk' })
    await settle()
    expect(reports()).toEqual([expect.objectContaining({ kind: 'chunk', message: 'No bajó X.js' })])
  })

  it('sin poder leer /version.json reporta igual', async () => {
    deployed = null
    reporter.reportClientError(new Error('error loading dynamically imported module'))
    await settle()
    expect(reports()).toHaveLength(1)
  })

  it('los errores que no son de chunks no esperan a /version.json', () => {
    reporter.reportClientError(new Error('otra cosa'))
    expect(reports()).toEqual([expect.objectContaining({ message: 'otra cosa' })])
  })

  it('con la recarga por chunk viejo en curso no reporta nada (ni lo cuenta)', async () => {
    stale.reloadForStaleChunk(() => {})
    reporter.reportClientError(new TypeError("Cannot read properties of undefined (reading 'default')"))
    await settle()
    expect(reports()).toEqual([])
    expect(reporter.clientErrorCountSince(0)).toBe(0)
  })
})
