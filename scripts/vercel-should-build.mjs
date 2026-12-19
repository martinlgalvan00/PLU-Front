#!/usr/bin/env node
/**
 * Ignored Build Step de Vercel.
 *
 * Exit 0: no hay cambios de producto, Vercel saltea el deploy.
 * Exit 1: hay que construir. Un error (clone corto, git ausente) también
 * construye: es más barato un deploy de más que dejar producción vieja.
 */
import { execFileSync } from 'node:child_process'

const previous = process.env.VERCEL_GIT_PREVIOUS_SHA
const current = process.env.VERCEL_GIT_COMMIT_SHA

if (!previous || !current || previous === current) {
  process.exit(1)
}

const paths = [
  'src',
  'server',
  'public',
  'api',
  'prisma',
  'shared',
  'supabase',
  'package.json',
  'package-lock.json',
  'vercel.json',
  'index.html',
  'vite.config.js',
  'scripts/vercel-should-build.mjs',
  'scripts/carry-previous-assets.mjs',
]

try {
  execFileSync('git', ['diff', '--quiet', previous, current, '--', ...paths], {
    stdio: 'ignore',
  })
} catch (error) {
  const status = error && typeof error.status === 'number' ? error.status : 1
  process.exit(status === 0 ? 0 : 1)
}

process.exit(0)
