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
