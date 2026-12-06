/**
 * Genera una clave Ed25519 para credenciales de entrada (QR PT1) y arma el
 * valor de PLU_TICKET_SIGNING_KEYS. — PLU ARG
 *
 *   node scripts/keys/generateTicketSigningKey.mjs --env production --kid t2612 \
 *        --out C:/ruta/fuera/del/repo/plu-ticket-keys.json [--previous actual.json] [--issue]
 *
 * - Escribe el JSON completo (con la privada) SOLO en --out, que tiene que
 *   estar fuera del repositorio. Por pantalla muestra kid y huella pública.
 * - Con --previous, la clave activa anterior pasa a "retired" conservando
 *   sólo su pública: lo ya emitido sigue verificando y la privada vieja se
 *   descarta (rotación).
 * - Sin --issue queda "issue": false (sólo verificar): primero se despliega
 *   la verificación en todos los puestos y recién después se activa la emisión.
 *
 * El contenido de --out se pega en la variable de entorno del entorno de
 * Vercel que corresponda (Production / Preview / Development: claves
 * DISTINTAS por entorno) y después se borra el archivo.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

function arg(name) {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : null
}

const environment = arg('env')
const kid = arg('kid')
const out = arg('out')
const previousPath = arg('previous')
const issue = process.argv.includes('--issue')

if (!['production', 'preview', 'development', 'test'].includes(environment ?? '')) {
  throw new Error('--env tiene que ser production, preview, development o test.')
}
if (!/^[a-z0-9-]{1,8}$/.test(kid ?? '')) throw new Error('--kid: 1 a 8 caracteres [a-z0-9-].')
if (!out) throw new Error('Falta --out.')
const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..')
if (path.resolve(out).toLowerCase().startsWith(repoRoot.toLowerCase())) {
  throw new Error('--out no puede estar dentro del repositorio: la clave privada no va a Git.')
}
if (existsSync(out)) throw new Error(`${out} ya existe: no se pisa una clave.`)

const keys = {}
let previous = null
if (previousPath) {
  previous = JSON.parse(readFileSync(previousPath, 'utf8'))
  if (previous.environment !== environment) throw new Error('--previous es de otro entorno.')
  for (const [oldKid, entry] of Object.entries(previous.keys ?? {})) {
    if (oldKid === kid) throw new Error(`El kid ${kid} ya existe.`)
    const publicPem = entry.publicPem ?? createPublicKey(createPrivateKey(entry.privatePem)).export({ type: 'spki', format: 'pem' })
    // La anterior queda sólo con la pública: retirada (o revocada, si ya lo estaba).
    keys[oldKid] = { publicPem, status: entry.status === 'revoked' ? 'revoked' : 'retired' }
  }
}

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
keys[kid] = { privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }) }

const keyring = { issuer: previous?.issuer ?? 'plu-arg', environment, activeKid: kid, issue, keys }
writeFileSync(out, JSON.stringify(keyring), { encoding: 'utf8', mode: 0o600, flag: 'wx' })

const fingerprint = createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex')
console.log(`Clave ${kid} (${environment}) escrita en ${out}`)
console.log(`Huella SHA-256 de la pública: ${fingerprint.slice(0, 32)}…`)
console.log(`Emisión: ${issue ? 'activada' : 'apagada (sólo verificar)'}`)
console.log('Pegá el contenido en PLU_TICKET_SIGNING_KEYS del entorno correcto y borrá el archivo.')
