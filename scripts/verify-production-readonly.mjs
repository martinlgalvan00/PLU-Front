// Chequeo de SOLO LECTURA del despliegue (producción por defecto).
//
// No inicia sesión, no manda cookies y no toca ninguna ruta con efecto: todo
// lo que pide es GET, salvo dos POST sin sesión que el servidor rechaza antes
// de llegar al handler (y antes del rate limiter, que es lo único que escribe
// en la base ante un visitante anónimo). Por eso tampoco consulta
// `/verify/:qr`: esa ruta pública sí pasa por el limitador.
//
// Uso:
//   node scripts/verify-production-readonly.mjs
//   node scripts/verify-production-readonly.mjs --url https://preview.example
//   node scripts/verify-production-readonly.mjs --expect-by-ticket   (falla si la ruta no está desplegada)
//   node scripts/verify-production-readonly.mjs --expect-cron        (falla si falta CRON_SECRET)
//
// Sale con 1 si algún control obligatorio falla.

const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? fallback : args[index + 1]
}

const BASE = String(option('url', 'https://www.powerliftingunited.ar')).replace(/\/+$/, '')
const ZERO = '00000000-0000-4000-8000-000000000000'
const TIMEOUT_MS = 15_000
const results = []

async function call(path, { method = 'GET', headers = {}, redirect = 'manual', base = BASE } = {}) {
  const started = performance.now()
  const response = await fetch(`${base}${path}`, {
    method,
    redirect,
    headers: { 'user-agent': 'readonly-deploy-check', accept: 'application/json, text/html', ...headers },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const text = await response.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    // No era JSON: el control decide si eso es un problema.
  }
  return { status: response.status, headers: response.headers, text, json, ms: Math.round(performance.now() - started) }
}

async function check(name, run, { required = true } = {}) {
  try {
    const { ok, detail } = await run()
    results.push({ name, ok, required, detail })
  } catch (error) {
    results.push({ name, ok: false, required, detail: `no respondió: ${error?.name ?? 'error'}` })
  }
}

await check('La portada responde', async () => {
  const r = await call('/')
  return { ok: r.status === 200 && /<div id="root"/.test(r.text), detail: `HTTP ${r.status}, ${r.ms} ms` }
})

await check('Cabeceras de seguridad del documento', async () => {
  const r = await call('/')
  const wanted = [
    'content-security-policy',
    'strict-transport-security',
    'x-content-type-options',
    'x-frame-options',
    'referrer-policy',
  ]
  const missing = wanted.filter((key) => !r.headers.get(key))
  return { ok: missing.length === 0, detail: missing.length ? `faltan: ${missing.join(', ')}` : 'las cinco presentes' }
})

await check('El dominio sin www redirige al oficial', async () => {
  const url = new URL(BASE)
  if (!url.hostname.startsWith('www.')) return { ok: true, detail: 'no aplica a esta URL' }
  const apex = `${url.protocol}//${url.hostname.slice(4)}`
  const r = await call('/', { base: apex })
  const location = r.headers.get('location') ?? ''
  return { ok: [301, 308].includes(r.status) && location.startsWith(BASE), detail: `HTTP ${r.status} → ${location || 'sin destino'}` }
})

await check('La API está viva', async () => {
  const r = await call('/api/health')
  return { ok: r.status === 200 && r.json?.status === 'ok', detail: `HTTP ${r.status}, entorno ${r.json?.environment ?? '?'}, ${r.ms} ms` }
})

await check('La API llega a sus dos bases y tiene su configuración', async () => {
  const r = await call('/api/ready')
  const checks = r.json?.checks ?? {}
  const failing = Object.entries(checks).filter(([, value]) => value !== true).map(([key]) => key)
  return {
    ok: r.status === 200 && r.json?.status === 'ready',
    detail: r.json ? `HTTP ${r.status}, ${failing.length ? `falla: ${failing.join(', ')}` : 'prisma, supabase y config en orden'}, ${r.ms} ms` : `HTTP ${r.status}`,
  }
})

// El router de tareas programadas corta antes de rutear: 503 si el despliegue
// no tiene el secreto, 401 si lo tiene y el pedido no lo trae. Se pide una
// tarea que no existe para que no haya forma de ejecutar ninguna.
// Sin el secreto no corre el cron de Vercel, pero las tareas igual corren
// cada 5 minutos mientras haya un panel de admin abierto
// (POST /api/admin-maintenance/run): es aviso, no falla. --expect-cron lo
// vuelve obligatorio.
await check(
  'El cron de Vercel tiene su secreto cargado',
  async () => {
    const r = await call('/api/internal/jobs/sondeo-inexistente')
    const state =
      r.status === 401
        ? 'cargado'
        : r.status === 503
          ? 'FALTA: las tareas corren solo con un panel de admin abierto'
          : 'respuesta inesperada'
    return { ok: r.status === 401, detail: `HTTP ${r.status}: ${state}` }
  },
  { required: flag('expect-cron') },
)

// Rutas de la puerta: sin sesión tienen que cortar en 401 y sin datos.
const CLOSED = [
  '/api/tickets/checkin/station/evento-inexistente',
  '/api/tickets/checkin/station/evento-inexistente/allowlist',
  `/api/tickets/checkin/operations/${ZERO}`,
  '/api/users',
]
for (const path of CLOSED) {
  await check(`Sin sesión no se lee ${path.replace(ZERO, ':id')}`, async () => {
    const r = await call(path)
    const leaks = /qr_token|gate_code|buyer_email|holder_name/i.test(r.text)
    return { ok: r.status === 401 && !leaks, detail: `HTTP ${r.status}${leaks ? ', ¡devuelve datos!' : ''}` }
  })
}

await check('Un POST sin la marca del navegador se rechaza', async () => {
  const r = await call(`/api/tickets/checkin/${ZERO}`, { method: 'POST' })
  return { ok: r.status === 403, detail: `HTTP ${r.status}` }
})

await check('Registrar un ingreso exige sesión', async () => {
  const r = await call(`/api/tickets/checkin/${ZERO}`, { method: 'POST', headers: { 'x-plu-request': 'browser' } })
  return { ok: r.status === 401, detail: `HTTP ${r.status}` }
})

// La ruta del ingreso por fila (auditoría del 09/12, A-02) distingue qué
// versión está desplegada: 401 = existe y pide sesión, 404 = todavía no.
await check(
  'Ingreso por fila de la lista sin señal desplegado',
  async () => {
    const r = await call(`/api/tickets/checkin/by-ticket/${ZERO}`, { method: 'POST', headers: { 'x-plu-request': 'browser' } })
    const state = r.status === 401 ? 'desplegado' : r.status === 404 ? 'NO desplegado' : 'respuesta inesperada'
    return { ok: r.status === 401, detail: `HTTP ${r.status}: ${state}` }
  },
  { required: flag('expect-by-ticket') },
)

// Piso de latencia del despliegue: ida y vuelta a la función sin tocar la
// base. Informativo; lo que mide incluye la red de quien corre el chequeo.
await check(
  'Piso de latencia de la API (10 pedidos a /api/health)',
  async () => {
    const samples = []
    for (let index = 0; index < 10; index += 1) samples.push((await call('/api/health')).ms)
    samples.sort((a, b) => a - b)
    return { ok: samples[4] < 400, detail: `mediana ${samples[4]} ms, peor ${samples[9]} ms` }
  },
  { required: false },
)

console.log(`\nChequeo de solo lectura — ${BASE}\n`)
for (const result of results) {
  const mark = result.ok ? 'OK    ' : result.required ? 'FALLA ' : 'AVISO '
  console.log(`${mark} ${result.name} — ${result.detail}`)
}
const failed = results.filter((result) => !result.ok && result.required)
const warned = results.filter((result) => !result.ok && !result.required)
console.log(`\n${results.length - failed.length - warned.length} en orden, ${failed.length} fallas, ${warned.length} avisos`)
process.exitCode = failed.length ? 1 : 0
