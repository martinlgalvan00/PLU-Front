import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as ticketValidation from '../src/lib/ticketValidation.js'
import * as validation from '../src/lib/validation.js'

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('ticketValidation.js', () => {
  it('no importa zod ni validation.js: la página de entradas no carga zod', () => {
    const files = [
      '../src/lib/ticketValidation.js',
      '../src/lib/ticketValidityPolicy.js',
      '../src/lib/ticketCredentials.js',
    ]
    for (const file of files) {
      expect(source(file), file).not.toMatch(/from\s+['"]zod['"]/)
      expect(source(file), file).not.toMatch(/from\s+['"][^'"]*\/validation\.js['"]/)
    }
  })

  it('el checkout importa la validación del módulo sin zod', () => {
    const checkout = source('../src/components/ui/TicketPurchaseSection.jsx')
    expect(checkout).toMatch(/from '\.\.\/\.\.\/lib\/ticketValidation\.js'/)
    expect(checkout).not.toMatch(/from '\.\.\/\.\.\/lib\/validation\.js'/)
  })

  it('validation.js re-exporta las mismas funciones y constantes', () => {
    for (const name of [
      'validateTicketAttendees',
      'validateTicketBuyer',
      'TICKET_BUYER_EMAIL_RE',
      'MAX_SAME_TYPE_PER_DNI',
      'MAX_TICKETS_PER_DNI',
    ]) {
      expect(validation[name], name).toBeDefined()
      expect(validation[name], name).toBe(ticketValidation[name])
    }
  })
})
