import { generateKeyPairSync, createVerify } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  buildGoogleWalletPayload,
  buildGoogleWalletSaveUrl,
  readGoogleWalletConfig,
} from '../server/modules/wallet/googleWallet.js'

// Par de claves efímero generado en el test: no es una credencial real.
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const pem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' })
const account = JSON.stringify({ client_email: 'wallet@plu.iam.gserviceaccount.com', private_key: pem })

const ticket = {
  id: 'b2222222-2222-4222-8222-222222222222',
  attendee_name: 'Lucía Ferraro',
  attendee_dni: '30111222',
  ticket_code: 'TCK-00012',
  gate_code: 'R8T-2WX',
  credential_label: 'Público general',
  valid_from: '2026-12-12T08:00:00.000Z',
}
const order = {
  eventTitle: 'Pitbull Classic 2026',
  eventSlug: 'pitbull-classic-2026',
  eventVenue: 'Maximal Strength Club',
  eventStartsAt: '2026-12-12T12:00:00.000Z',
}

function decode(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
}

describe('readGoogleWalletConfig', () => {
  it('apagado sin emisor, con emisor no numérico o con una clave rota', () => {
    expect(readGoogleWalletConfig({})).toBeNull()
    expect(readGoogleWalletConfig({ GOOGLE_WALLET_ISSUER_ID: 'abc', GOOGLE_WALLET_SERVICE_ACCOUNT: account })).toBeNull()
    expect(readGoogleWalletConfig({ GOOGLE_WALLET_ISSUER_ID: '338', GOOGLE_WALLET_SERVICE_ACCOUNT: '{nope' })).toBeNull()
    expect(
      readGoogleWalletConfig({ GOOGLE_WALLET_ISSUER_ID: '338', GOOGLE_WALLET_SERVICE_ACCOUNT: '{"client_email":"x"}' }),
    ).toBeNull()
  })

  it('acepta la PEM con saltos de línea escapados', () => {
    const escaped = JSON.stringify({ client_email: 'w@x', private_key: pem.replace(/\n/g, '\\n') })
    const config = readGoogleWalletConfig({ GOOGLE_WALLET_ISSUER_ID: '338', GOOGLE_WALLET_SERVICE_ACCOUNT: escaped })
    expect(config.privateKey).toContain('\n')
  })
})

describe('pase de Google Wallet', () => {
  const config = readGoogleWalletConfig({
    GOOGLE_WALLET_ISSUER_ID: '3388000000012345',
    GOOGLE_WALLET_SERVICE_ACCOUNT: account,
  })

  it('lleva el mismo QR, el código para dictar y nunca el DNI', () => {
    const payload = buildGoogleWalletPayload(config, { ticket, order, qrText: 'https://x/?credencial=abc' })
    const object = payload.eventTicketObjects[0]
    expect(object.barcode).toEqual({ type: 'QR_CODE', value: 'https://x/?credencial=abc', alternateText: 'R8T-2WX' })
    expect(object.classId).toBe('3388000000012345.plu-pitbull-classic-2026')
    expect(object.id).toBe(`3388000000012345.ticket-${ticket.id}`)
    expect(object.ticketHolderName).toBe('Lucía Ferraro')
    expect(payload.eventTicketClasses[0].eventName.defaultValue.value).toBe('Pitbull Classic 2026')
    expect(JSON.stringify(payload)).not.toContain('30111222')
  })

  it('firma un JWT savetowallet verificable con la clave pública', () => {
    const url = buildGoogleWalletSaveUrl(config, {
      ticket,
      order,
      qrText: 'abc',
      appUrl: 'https://www.powerliftingunited.ar',
    })
    const prefix = 'https://pay.google.com/gp/v/save/'
    expect(url.startsWith(prefix)).toBe(true)
    const [header, claims, signature] = url.slice(prefix.length).split('.')
    expect(decode(header)).toEqual({ alg: 'RS256', typ: 'JWT' })
    expect(decode(claims)).toMatchObject({
      iss: 'wallet@plu.iam.gserviceaccount.com',
      aud: 'google',
      typ: 'savetowallet',
      origins: ['https://www.powerliftingunited.ar'],
    })
    const valid = createVerify('RSA-SHA256')
      .update(`${header}.${claims}`)
      .verify(keys.publicKey, Buffer.from(signature, 'base64url'))
    expect(valid).toBe(true)
  })
})
