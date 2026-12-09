import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { isClientId } from '@shared/spotify'
import type { StoredTokens, TokenStore } from './auth'

/** Lo que se usa de `safeStorage` de Electron (inyectable para tests). */
export interface Cipher {
  isEncryptionAvailable(): boolean
  encryptString(text: string): Buffer
  decryptString(data: Buffer): string
}

function parse(text: string): StoredTokens | null {
  try {
    const v = JSON.parse(text) as Record<string, unknown>
    if (!isClientId(v.clientId) || typeof v.accessToken !== 'string' || typeof v.refreshToken !== 'string') return null
    if (v.accessToken === '' || v.refreshToken === '' || typeof v.expiresAt !== 'number' || !Number.isFinite(v.expiresAt)) return null
    return { clientId: v.clientId, accessToken: v.accessToken, refreshToken: v.refreshToken, expiresAt: v.expiresAt }
  } catch {
    return null
  }
}

/**
 * Tokens de Spotify en `<userData>/spotify-tokens.bin`, cifrados con `safeStorage` (DPAPI en
 * Windows). Si el cifrado no está disponible, los tokens viven solo en memoria (no se escriben en
 * claro): habrá que volver a conectar al reiniciar. Nunca se registra su contenido.
 */
export function createTokenStore(file: string, cipher: Cipher): TokenStore {
  let cache: StoredTokens | null | undefined
  const remove = (): void => {
    try {
      rmSync(file, { force: true })
    } catch {
      // Sin permisos o bloqueado: se ignora (los tokens en memoria ya no existen).
    }
  }
  return {
    load() {
      if (cache !== undefined) return cache
      cache = null
      try {
        if (cipher.isEncryptionAvailable()) cache = parse(cipher.decryptString(readFileSync(file)))
      } catch {
        cache = null // no existe o no se puede descifrar (otro usuario/equipo)
      }
      return cache
    },
    save(tokens) {
      cache = { ...tokens }
      if (!cipher.isEncryptionAvailable()) {
        remove()
        return
      }
      try {
        mkdirSync(dirname(file), { recursive: true })
        const tmp = `${file}.${process.pid}.tmp`
        writeFileSync(tmp, cipher.encryptString(JSON.stringify(tokens)))
        renameSync(tmp, file)
      } catch {
        console.error('No se pudo guardar la sesión de Spotify en disco')
      }
    },
    clear() {
      cache = null
      remove()
    }
  }
}
