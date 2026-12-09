import { describe, expect, it } from 'vitest'
import { wantDoubled } from './autoDouble'

describe('wantDoubled', () => {
  it('lista de ancho normal o intermedio: no', () => {
    expect(wantDoubled(275)).toBe(false)
    expect(wantDoubled(525)).toBe(false)
  })
  it('lista de 550 o más: sí', () => {
    expect(wantDoubled(550)).toBe(true)
    expect(wantDoubled(900)).toBe(true)
  })
  it('lista oculta o medida inválida: no', () => {
    expect(wantDoubled(0)).toBe(false)
    expect(wantDoubled(NaN)).toBe(false)
  })
})
