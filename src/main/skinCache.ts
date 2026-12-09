import { createHash } from 'node:crypto'
import { renameSync, writeFileSync } from 'node:fs'

/** Electron-free: piezas puras/de disco de la caché de skins (probadas en skinCache.test.ts). */
export const MD5 = /^[0-9a-f]{32}$/
/** Tope razonable para un .wsz (las skins reales pesan menos de 1 MB). */
export const MAX_SKIN_BYTES = 20 * 1024 * 1024

export const md5Of = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('hex')

/** `undefined` (skin por defecto) o `skin://<md5 de 32 hex>/skin.wsz`. */
export const isValidSkinSetting = (url: unknown): url is string | undefined =>
  url === undefined || (typeof url === 'string' && /^skin:\/\/[0-9a-f]{32}\/skin\.wsz$/.test(url))

/** true si el tamaño es aceptable y (si se da `expectedMd5`) el contenido coincide con el id. */
export function isAcceptableSkin(bytes: Uint8Array, expectedMd5?: string): boolean {
  if (bytes.length === 0 || bytes.length > MAX_SKIN_BYTES) return false
  return expectedMd5 == null || md5Of(bytes) === expectedMd5
}

/** Escritura atómica: temporal + rename. */
export function writeAtomic(file: string, bytes: Uint8Array): void {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, bytes)
  renameSync(tmp, file)
}
