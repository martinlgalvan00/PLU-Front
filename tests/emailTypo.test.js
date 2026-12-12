import { describe, expect, it } from 'vitest'
import { suggestEmailFix } from '../src/lib/emailTypo.js'

describe('suggestEmailFix', () => {
  it.each([
    ['juana@gmail.con', 'juana@gmail.com'],
    ['juana@gmial.com', 'juana@gmail.com'],
    ['juana@gmail.co', 'juana@gmail.com'],
    ['juana@hotmial.com', 'juana@hotmail.com'],
    ['juana@hotmail.con.ar', 'juana@hotmail.com.ar'],
    ['juana@outlok.com', 'juana@outlook.com'],
    ['juana@yahoo.com.ra', 'juana@yahoo.com.ar'],
    ['Juana.Perez@Gmail.Con', 'Juana.Perez@gmail.com'],
  ])('%s → %s', (typed, expected) => {
    expect(suggestEmailFix(typed)).toBe(expected)
  })

  it.each([
    'juana@gmail.com',
    'juana@yahoo.com.ar',
    'juana@hotmail.com.ar',
    'juana@uba.ar',
    'juana@gmx.com',
    'juana@empresa.com.ar',
    'juana@',
    'juana',
    '',
    'juana@gmail',
  ])('%s no tiene sugerencia', (typed) => {
    expect(suggestEmailFix(typed)).toBeNull()
  })
})
