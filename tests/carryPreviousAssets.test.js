// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_AGE_MS,
  MAX_GENERATIONS,
  carryPreviousAssets,
  isSafeAssetName,
  planCarryOver,
  previousOrigin,
} from '../scripts/carry-previous-assets.mjs'

const HOUR = 60 * 60 * 1000
const NOW = 1_800_000_000_000

describe('planCarryOver: qué assets del deploy anterior se conservan', () => {
  it('sin manifest anterior empieza en la generación 1 y no hereda nada', () => {
    const { manifest, carry } = planCarryOver({
      previous: null,
      currentFiles: ['index-B.js'],
      build: 'b',
      now: NOW,
    })
    expect(manifest).toMatchObject({ build: 'b', generation: 1, files: ['index-B.js'], retired: {} })
    expect(carry).toEqual([])
  })

  it('retira ahora lo que el deploy en producción generaba y este build no', () => {
    const previous = { generation: 4, files: ['index-A.js', 'logo-X.webp'], retired: {} }
    const { manifest, carry } = planCarryOver({
      previous,
      currentFiles: ['index-B.js', 'logo-X.webp'],
      build: 'b',
      now: NOW,
    })
    expect(manifest.generation).toBe(5)
    expect(carry).toEqual(['index-A.js'])
    expect(manifest.retired).toEqual({ 'index-A.js': { generation: 5, at: NOW } })
  })

  it('encadena lo que el anterior conservaba, con tope de generaciones y de antigüedad', () => {
    const previous = {
      generation: 20,
      files: ['index-T.js'],
      retired: {
        'reciente-R.js': { generation: 19, at: NOW - HOUR },
        'muchos-deploys-M.js': { generation: 21 - MAX_GENERATIONS - 1, at: NOW - HOUR },
        'viejo-V.js': { generation: 20, at: NOW - MAX_AGE_MS - 1 },
        'volvio-W.js': { generation: 19, at: NOW - HOUR },
      },
    }
    const { manifest, carry } = planCarryOver({
      previous,
      currentFiles: ['index-U.js', 'volvio-W.js'],
      build: 'u',
      now: NOW,
    })
    expect(carry).toEqual(['index-T.js', 'reciente-R.js'])
    expect(manifest.retired['reciente-R.js']).toEqual({ generation: 19, at: NOW - HOUR })
  })

  it('ignora nombres que podrían escribir fuera de dist/assets y manifests mal formados', () => {
    const previous = {
      generation: 1,
      files: ['../server.js', 'a/b.js', '..hidden.js', 'ok-1.js'],
      retired: { '../../etc': { generation: 1, at: NOW } },
    }
    expect(planCarryOver({ previous, currentFiles: [], build: 'x', now: NOW }).carry).toEqual([
      'ok-1.js',
    ])
    expect(
      planCarryOver({ previous: { files: 'x' }, currentFiles: [], build: 'x', now: NOW }).manifest
        .generation,
    ).toBe(1)
    expect(isSafeAssetName('jspdf.es.min-BD60RCW-.js')).toBe(true)
  })
})

describe('previousOrigin', () => {
  it('solo hereda en el build de producción de Vercel', () => {
    expect(previousOrigin({})).toBeNull()
    expect(
      previousOrigin({ VERCEL_ENV: 'preview', VERCEL_PROJECT_PRODUCTION_URL: 'pluarg.com.ar' }),
    ).toBeNull()
    expect(
      previousOrigin({ VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'www.pluarg.com.ar' }),
    ).toBe('https://www.pluarg.com.ar')
    expect(
      previousOrigin({ VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'x.ar/../y' }),
    ).toBeNull()
  })
})

describe('carryPreviousAssets en un dist real', () => {
  let dist
  beforeEach(() => {
    dist = mkdtempSync(path.join(os.tmpdir(), 'plu-carry-'))
    mkdirSync(path.join(dist, 'assets'))
    writeFileSync(path.join(dist, 'assets', 'index-B.js'), 'nuevo')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    rmSync(dist, { recursive: true, force: true })
  })

  const env = {
    VERCEL_ENV: 'production',
    VERCEL_PROJECT_PRODUCTION_URL: 'prod.example',
    VERCEL_GIT_COMMIT_SHA: 'sha-b',
  }

  it('baja los retirados, no pisa los propios y saca del manifest lo que no bajó', async () => {
    const fetchMock = vi.fn(async (url) => {
      const { pathname } = new URL(url)
      if (pathname === '/assets-manifest.json') {
        return Response.json({
          generation: 3,
          files: ['index-A.js', 'index-B.js', 'perdido-P.js', 'html-H.js'],
          retired: {},
        })
      }
      if (pathname === '/assets/index-A.js') {
        return new Response('viejo', { headers: { 'content-type': 'text/javascript' } })
      }
      if (pathname === '/assets/html-H.js') {
        return new Response('<html>', { headers: { 'content-type': 'text/html' } })
      }
      return new Response('', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const manifest = await carryPreviousAssets({ distDir: dist, env, now: NOW, log: () => {} })

    expect(readdirSync(path.join(dist, 'assets')).sort()).toEqual(['index-A.js', 'index-B.js'])
    expect(readFileSync(path.join(dist, 'assets', 'index-B.js'), 'utf8')).toBe('nuevo')
    expect(Object.keys(manifest.retired)).toEqual(['index-A.js'])
    const written = JSON.parse(readFileSync(path.join(dist, 'assets-manifest.json'), 'utf8'))
    expect(written).toMatchObject({ build: 'sha-b', generation: 4, files: ['index-B.js'] })
    expect(fetchMock.mock.calls.some(([url]) => url.includes('/assets/index-B.js'))).toBe(false)
  })

  it('sin red no rompe el build: publica solo su propio manifest', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('sin red'))))
    const manifest = await carryPreviousAssets({ distDir: dist, env, now: NOW, log: () => {} })
    expect(manifest).toMatchObject({ generation: 1, files: ['index-B.js'], retired: {} })
  })

  it('fuera de Vercel no sale a la red', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await carryPreviousAssets({ distDir: dist, env: {}, now: NOW, log: () => {} })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
