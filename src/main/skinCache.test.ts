import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isAcceptableSkin, isValidSkinSetting, MAX_SKIN_BYTES, md5Of, writeAtomic } from './skinCache'

const bytes = Buffer.from('hola skin')

describe('skinCache', () => {
  it('acepta si el md5 coincide y rechaza si no', () => {
    expect(isAcceptableSkin(bytes, md5Of(bytes))).toBe(true)
    expect(isAcceptableSkin(bytes, '0'.repeat(32))).toBe(false)
    expect(isAcceptableSkin(bytes)).toBe(true)
  })
  it('rechaza vacío y demasiado grande', () => {
    expect(isAcceptableSkin(Buffer.alloc(0))).toBe(false)
    expect(isAcceptableSkin(Buffer.alloc(MAX_SKIN_BYTES + 1))).toBe(false)
  })
  it('valida el ajuste de skin', () => {
    expect(isValidSkinSetting(undefined)).toBe(true)
    expect(isValidSkinSetting(`skin://${'a'.repeat(32)}/skin.wsz`)).toBe(true)
    expect(isValidSkinSetting('skin://abc/skin.wsz')).toBe(false)
    expect(isValidSkinSetting('https://x/y.wsz')).toBe(false)
    expect(isValidSkinSetting(5)).toBe(false)
  })
  it('writeAtomic deja solo el archivo final', () => {
    const dir = mkdtempSync(join(tmpdir(), 'winap-cache-'))
    writeAtomic(join(dir, 'a.wsz'), bytes)
    expect(readdirSync(dir)).toEqual(['a.wsz'])
    expect(readFileSync(join(dir, 'a.wsz'))).toEqual(bytes)
    rmSync(dir, { recursive: true, force: true })
  })
})
