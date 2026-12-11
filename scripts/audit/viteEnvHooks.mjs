// Gancho de carga de Node (ver viteEnvLoader.mjs): en los módulos de src/,
// `import.meta.env` pasa a ser un entorno vacío de solo lectura.
const VITE_ENV = '({ PROD: false, DEV: false, MODE: "audit", SSR: true })'

export async function load(url, context, next) {
  const result = await next(url, context)
  if (!url.includes('/src/') || result.format !== 'module' || result.source == null) return result
  const source = String(result.source)
  if (!source.includes('import.meta.env')) return result
  return { ...result, source: source.replaceAll('import.meta.env', VITE_ENV) }
}
