#!/usr/bin/env node
// Monitor de DEV para la capacitación de Seguridad.
//
// Una pasada de solo lectura sobre el despliegue de `dev`: no inicia sesión, no
// escanea, no manda mails y no toca la base. DEV y producción comparten la
// misma base, así que este script nunca escribe nada.
//
// Qué mira:
//   1. API: /api/health y /api/ready (entorno preview, prisma + supabase).
//   2. Endurecimiento: rutas privadas sin sesión, webhook sin firma, sin x-powered-by.
//   3. Arranque: el index trae el guardián (#177) y su JS de entrada responde 200
//      (un 404 ahí es la pantalla en blanco después de un deploy).
//   4. Portal de Seguridad renderizado (Playwright, 390 y 1280 px): sin errores
//      de página, con el campo del código, el botón y la pestaña "Con tu cuenta",
//      sin scroll horizontal.
//   5. GitHub (si hay `gh`): que Vercel desplegó la punta de origin/dev, el CI
//      de esa punta y los PR abiertos contra dev con su estado.
//
// Uso:
//   node scripts/monitor-dev.mjs                 # informe legible, exit 1 si algo falla
//   node scripts/monitor-dev.mjs --json          # mismo informe en JSON
//   node scripts/monitor-dev.mjs --no-browser    # sin Playwright (más rápido)
//   DEV_URL=https://... EVENT_SLUG=... node scripts/monitor-dev.mjs
import { execFileSync } from 'node:child_process'

const DEV_URL = (process.env.DEV_URL || 'https://plu-git-dev-martinlgalvan00s-projects.vercel.app').replace(/\/+$/, '')
const EVENT_SLUG = process.env.EVENT_SLUG || 'pitbull-classic-2026'
const DEV_BRANCH = process.env.DEV_BRANCH || 'dev'
const args = new Set(process.argv.slice(2))
const asJson = args.has('--json')
const withBrowser = !args.has('--no-browser')

/** @type {{ area: string, name: string, level: 'ok' | 'warn' | 'fail', detail: string }[]} */
const results = []
const record = (area, name, level, detail = '') => results.push({ area, name, level, detail })

async function timedFetch(path, init = {}) {
  const started = performance.now()
  const response = await fetch(`${DEV_URL}${path}`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
    ...init,
  })
  return { response, ms: Math.round(performance.now() - started) }
}

async function checkApi() {
  try {
    const { response, ms } = await timedFetch('/api/health')
    const body = await response.json().catch(() => ({}))
    if (body.status !== 'ok') record('api', 'health', 'fail', `HTTP ${response.status}`)
    else if (body.environment !== 'preview') {
      // Si DEV dijera "production", los mails de acceso saldrían a www.powerliftingunited.ar.
      record('api', 'health', 'fail', `entorno "${body.environment}", se esperaba "preview"`)
    } else record('api', 'health', ms > 3000 ? 'warn' : 'ok', `${ms} ms`)
  } catch (error) {
    record('api', 'health', 'fail', error.message)
  }

  try {
    const { response, ms } = await timedFetch('/api/ready')
    const body = await response.json().catch(() => ({}))
    const failing = Object.entries(body.checks ?? {}).filter(([, ok]) => !ok).map(([key]) => key)
    if (body.status !== 'ready' || failing.length) {
      record('api', 'ready', 'fail', `status=${body.status ?? response.status} fallan: ${failing.join(', ') || '?'}`)
    } else record('api', 'ready', ms > 5000 ? 'warn' : 'ok', `${ms} ms`)
  } catch (error) {
    record('api', 'ready', 'fail', error.message)
  }

  try {
    const { response } = await timedFetch('/api/events/catalog')
    const body = await response.json()
    const events = Array.isArray(body) ? body : (body.events ?? body.data ?? [])
    const event = events.find((item) => item.slug === EVENT_SLUG)
    if (!event) record('api', 'evento', 'fail', `${EVENT_SLUG} no está en el catálogo`)
    else record('api', 'evento', 'ok', `${EVENT_SLUG} (${event.status})`)
  } catch (error) {
    record('api', 'evento', 'fail', error.message)
  }
}

async function checkHardening() {
  try {
    const { response } = await timedFetch('/api/payments/operations')
    const ok = response.status === 401 || response.status === 403
    record('seguridad-api', 'ruta privada sin sesión', ok ? 'ok' : 'fail', `HTTP ${response.status}`)
  } catch (error) {
    record('seguridad-api', 'ruta privada sin sesión', 'fail', error.message)
  }
  try {
    // Igual que Deployment smoke: sin firma se rechaza antes de leer el pago.
    const { response } = await timedFetch('/api/payments/webhook/mercadopago?type=payment&data.id=1234', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 1, type: 'payment', data: { id: '1234' } }),
    })
    const ok = response.status === 400 || response.status === 401
    record('seguridad-api', 'webhook sin firma', ok ? 'ok' : 'fail', `HTTP ${response.status}`)
  } catch (error) {
    record('seguridad-api', 'webhook sin firma', 'fail', error.message)
  }
  try {
    const { response } = await timedFetch('/api/health', { method: 'HEAD' })
    const leaked = response.headers.get('x-powered-by')
    record('seguridad-api', 'sin x-powered-by', leaked ? 'fail' : 'ok', leaked ?? '')
  } catch (error) {
    record('seguridad-api', 'sin x-powered-by', 'fail', error.message)
  }
}

async function checkBoot() {
  const path = `/evento/${encodeURIComponent(EVENT_SLUG)}/seguridad`
  try {
    const { response, ms } = await timedFetch(path)
    const html = await response.text()
    if (response.status !== 200) {
      record('arranque', 'portal (HTML)', 'fail', `HTTP ${response.status}`)
      return
    }
    record('arranque', 'portal (HTML)', ms > 3000 ? 'warn' : 'ok', `${ms} ms`)
    record(
      'arranque',
      'guardián de deploy',
      html.includes('plu-boot-stale-entry') ? 'ok' : 'fail',
      html.includes('plu-boot-stale-entry') ? '' : 'falta el marcador plu-boot-stale-entry',
    )
    const entries = [...new Set(html.match(/\/assets\/index-[\w-]+\.js/g) ?? [])]
    if (!entries.length) {
      record('arranque', 'JS de entrada', 'fail', 'el index no referencia /assets/index-*.js')
      return
    }
    for (const entry of entries) {
      const asset = await timedFetch(entry, { method: 'HEAD' })
      record('arranque', 'JS de entrada', asset.response.status === 200 ? 'ok' : 'fail', `${entry} → ${asset.response.status}`)
    }
  } catch (error) {
    record('arranque', 'portal (HTML)', 'fail', error.message)
  }
}

async function checkPortalRender() {
  let chromium
  try {
    ;({ chromium } = await import('playwright'))
  } catch {
    record('portal', 'render', 'warn', 'Playwright no está instalado: se saltea')
    return
  }
  const browser = await chromium.launch()
  try {
    for (const viewport of [
      { name: 'celular 390', width: 390, height: 844 },
      { name: 'escritorio 1280', width: 1280, height: 800 },
    ]) {
      const context = await browser.newContext({ viewport, locale: 'es-AR' })
      const page = await context.newPage()
      const pageErrors = []
      const failedApi = []
      page.on('pageerror', (error) => pageErrors.push(error.message))
      page.on('response', (response) => {
        if (response.url().includes('/api/') && response.status() >= 500) {
          failedApi.push(`${response.status()} ${new URL(response.url()).pathname}`)
        }
      })
      const started = performance.now()
      await page.goto(`${DEV_URL}/evento/${encodeURIComponent(EVENT_SLUG)}/seguridad`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      })
      // Lo mínimo que tiene que ver quien llega del mail o escribe la URL.
      const codeInput = page.locator('input').first()
      const ready = await codeInput.waitFor({ state: 'visible', timeout: 20_000 }).then(() => true, () => false)
      const ms = Math.round(performance.now() - started)
      const accountTab = await page.getByRole('tab', { name: /cuenta/i }).or(page.getByRole('button', { name: /con tu cuenta/i })).count()
      const submit = await page.getByRole('button', { name: /entrar/i }).count()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

      const problems = []
      if (!ready) problems.push('no apareció el campo del código')
      if (!accountTab) problems.push('falta "Con tu cuenta"')
      if (!submit) problems.push('falta el botón Entrar')
      if (overflow > 1) problems.push(`scroll horizontal de ${overflow}px`)
      if (pageErrors.length) problems.push(`errores: ${pageErrors.slice(0, 2).join(' | ')}`)
      if (failedApi.length) problems.push(`API 5xx: ${failedApi.slice(0, 3).join(', ')}`)
      record(
        'portal',
        viewport.name,
        problems.length ? 'fail' : ms > 8000 ? 'warn' : 'ok',
        problems.length ? problems.join('; ') : `listo en ${ms} ms`,
      )
      await context.close()
    }
  } finally {
    await browser.close()
  }
}

function gh(argv) {
  return execFileSync('gh', argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 }).trim()
}

function checkGitHub() {
  let tip
  try {
    tip = gh(['api', `repos/{owner}/{repo}/commits/${DEV_BRANCH}`, '--jq', '.sha'])
  } catch {
    record('github', 'gh', 'warn', 'gh no está disponible o sin sesión: se saltea')
    return
  }
  const short = tip.slice(0, 8)

  try {
    const statuses = JSON.parse(gh(['api', `repos/{owner}/{repo}/commits/${tip}/statuses`]))
    const vercel = statuses.find((status) => status.context === 'Vercel')
    if (!vercel) record('github', 'deploy de la punta', 'warn', `${short}: Vercel todavía no informó`)
    else if (vercel.state === 'success') record('github', 'deploy de la punta', 'ok', `${short} desplegado`)
    else if (vercel.state === 'pending') record('github', 'deploy de la punta', 'warn', `${short} desplegando`)
    else record('github', 'deploy de la punta', 'fail', `${short}: Vercel ${vercel.state}`)
  } catch (error) {
    record('github', 'deploy de la punta', 'warn', error.message)
  }

  try {
    const runs = JSON.parse(
      gh(['run', 'list', '--branch', DEV_BRANCH, '--limit', '20', '--json', 'databaseId,name,status,conclusion,headSha,event']),
    ).filter((run) => run.headSha === tip)
    const ci = runs.find((run) => run.name === 'CI' && run.event === 'push')
    const smoke = runs.find((run) => run.name === 'Deployment smoke')
    if (!ci) record('github', 'CI de la punta', 'warn', `${short}: sin run de CI`)
    else if (ci.status !== 'completed') record('github', 'CI de la punta', 'warn', `${short}: corriendo (${ci.databaseId})`)
    else if (ci.conclusion === 'success') record('github', 'CI de la punta', 'ok', `${short} verde`)
    else if (ci.conclusion === 'cancelled') {
      // Un cancelado no es verde: dev queda sin verificar. Suele ser un push o
      // un relanzamiento de un run viejo en el mismo grupo de concurrency.
      record('github', 'CI de la punta', 'warn', `${short}: cancelado, dev sin verificar (${ci.databaseId})`)
    } else record('github', 'CI de la punta', 'fail', `${short}: ${ci.conclusion} (${ci.databaseId})`)
    if (smoke) {
      const level = smoke.status !== 'completed' ? 'warn' : smoke.conclusion === 'success' ? 'ok' : 'fail'
      record('github', 'smoke del deploy', level, `${smoke.status}/${smoke.conclusion || '…'}`)
    }
  } catch (error) {
    record('github', 'CI de la punta', 'warn', error.message)
  }

  try {
    const prs = JSON.parse(
      gh(['pr', 'list', '--base', DEV_BRANCH, '--state', 'open', '--json', 'number,title,isDraft,statusCheckRollup,mergeable']),
    )
    if (!prs.length) record('github', 'PR abiertos a dev', 'ok', 'ninguno')
    for (const pr of prs) {
      const checks = pr.statusCheckRollup ?? []
      const failed = checks.filter((check) => ['FAILURE', 'ERROR', 'TIMED_OUT'].includes(check.conclusion ?? check.state))
      const pending = checks.filter((check) => check.status && check.status !== 'COMPLETED')
      const state = failed.length ? 'checks en rojo' : pending.length ? 'checks corriendo' : 'checks en verde, listo para mergear'
      record(
        'github',
        `PR #${pr.number}${pr.isDraft ? ' (borrador)' : ''}`,
        failed.length ? 'fail' : 'warn',
        `${state}${pr.mergeable === 'CONFLICTING' ? ', CON CONFLICTOS' : ''} — ${pr.title}`,
      )
    }
  } catch (error) {
    record('github', 'PR abiertos a dev', 'warn', error.message)
  }
}

const startedAt = new Date()
await Promise.all([checkApi(), checkHardening(), checkBoot()])
if (withBrowser) await checkPortalRender()
checkGitHub()

const failures = results.filter((result) => result.level === 'fail')
const warnings = results.filter((result) => result.level === 'warn')

if (asJson) {
  console.log(JSON.stringify({ url: DEV_URL, event: EVENT_SLUG, at: startedAt.toISOString(), failures: failures.length, warnings: warnings.length, results }, null, 2))
} else {
  const icon = { ok: '✔', warn: '…', fail: '✖' }
  console.log(`Monitor DEV — ${DEV_URL}`)
  console.log(`Portal de Seguridad: ${DEV_URL}/evento/${EVENT_SLUG}/seguridad`)
  // Hora de Argentina (UTC−3, sin horario de verano) sin depender del ICU de Node.
  const local = new Date(startedAt.getTime() - 3 * 3600_000).toISOString().replace('T', ' ').slice(0, 19)
  console.log(`${local} (ART)\n`)
  const order = ['api', 'seguridad-api', 'arranque', 'portal', 'github']
  const sorted = [...results].sort((a, b) => order.indexOf(a.area) - order.indexOf(b.area))
  let area = ''
  for (const result of sorted) {
    if (result.area !== area) {
      area = result.area
      console.log(`[${area}]`)
    }
    console.log(`  ${icon[result.level]} ${result.name}${result.detail ? ` — ${result.detail}` : ''}`)
  }
  console.log(`\n${failures.length ? `✖ ${failures.length} falla(s)` : '✔ Sin fallas'}${warnings.length ? `, ${warnings.length} aviso(s)` : ''}`)
}

process.exitCode = failures.length ? 1 : 0
