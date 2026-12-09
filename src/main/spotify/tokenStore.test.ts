import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createTokenStore, type Cipher } from './tokenStore'

const TOKENS = { clientId: 'a'.repeat(32), accessToken: 'ACC-secreto', refreshToken: 'REF-secreto', expiresAt: 123 }
// "Cifrado" de prueba reversible que no deja el texto en claro.
const cipher = (available = true): Cipher => ({
  isEncryptionAvailable: () => available,
  encryptString: (t) => Buffer.from(Buffer.from(t, 'utf8').map((b) => b ^ 0x5a)),
  decryptString: (d) => Buffer.from(d.map((b) => b ^ 0x5a)).toString('utf8')
})

let dir = ''
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('createTokenStore', () => {
  it('guarda cifrado (sin texto en claro) y lo recupera en otra instancia', () => {
    dir = mkdtempSync(join(tmpdir(), 'sp-'))
    const file = join(dir, 'spotify-tokens.bin')
    createTokenStore(file, cipher()).save(TOKENS)
    expect(readFileSync(file).toString('utf8')).not.toContain('ACC-secreto')
    expect(createTokenStore(file, cipher()).load()).toEqual(TOKENS)
  })
  it('sin cifrado disponible: solo en memoria, nada en disco', () => {
    dir = mkdtempSync(join(tmpdir(), 'sp-'))
    const file = join(dir, 'spotify-tokens.bin')
    const s = createTokenStore(file, cipher(false))
    s.save(TOKENS)
    expect(s.load()).toEqual(TOKENS)
    expect(existsSync(file)).toBe(false)
  })
  it('sin cifrado disponible: un archivo de tokens previo se borra al guardar (nada en claro ni viejo en disco)', () => {
    dir = mkdtempSync(join(tmpdir(), 'sp-'))
    const file = join(dir, 'spotify-tokens.bin')
    createTokenStore(file, cipher()).save(TOKENS)
    expect(existsSync(file)).toBe(true)
    const s = createTokenStore(file, cipher(false))
    s.save({ ...TOKENS, accessToken: 'ACC-nuevo' })
    expect(existsSync(file)).toBe(false)
    expect(s.load()?.accessToken).toBe('ACC-nuevo')
  })
  it('archivo corrupto o ilegible → null; clear borra el archivo', () => {
    dir = mkdtempSync(join(tmpdir(), 'sp-'))
    const file = join(dir, 'spotify-tokens.bin')
    writeFileSync(file, 'basura')
    expect(createTokenStore(file, cipher()).load()).toBeNull()
    const s = createTokenStore(file, cipher())
    s.save(TOKENS)
    s.clear()
    expect(s.load()).toBeNull()
    expect(existsSync(file)).toBe(false)
  })
})
