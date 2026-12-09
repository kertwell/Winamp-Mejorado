import { posix, win32 } from 'node:path'
import { isAudioFile } from '@shared/audio'

/**
 * Reglas puras (sin Electron) del protocolo `media://`: interpretación de la cabecera `Range` y
 * validación de la ruta local que se pide. Se prueban con vitest.
 */

export type RangeResult =
  | { kind: 'full' }
  | { kind: 'range'; start: number; end: number }
  | { kind: 'invalid' }

/**
 * Interpreta `Range: bytes=…` para un archivo de `size` bytes.
 * - Sin cabecera, vacía o con varios rangos (`a-b,c-d`): `full` (RFC 9110 permite ignorarla).
 * - `a-`, `a-b` (b se recorta al final) y `-n` (los últimos n bytes): `range` con `end` inclusivo.
 * - Cualquier otra cosa, o un rango fuera del archivo: `invalid` (el llamador responde 416).
 */
export function parseRange(header: string | null, size: number): RangeResult {
  if (header == null || header.trim() === '') return { kind: 'full' }
  const spec = /^bytes=(.*)$/.exec(header.trim())
  if (spec == null) return { kind: 'invalid' }
  if (spec[1]!.includes(',')) return { kind: 'full' }
  const match = /^(\d*)-(\d*)$/.exec(spec[1]!)
  if (match == null || (match[1] === '' && match[2] === '')) return { kind: 'invalid' }
  const first = match[1] === '' ? null : Number(match[1])
  const second = match[2] === '' ? null : Number(match[2])
  if ((first != null && !Number.isSafeInteger(first)) || (second != null && !Number.isSafeInteger(second))) {
    return { kind: 'invalid' }
  }
  if (size <= 0) return { kind: 'invalid' }
  if (first == null) {
    // bytes=-n: los últimos n bytes.
    if (second == null || second === 0) return { kind: 'invalid' }
    return { kind: 'range', start: Math.max(0, size - second), end: size - 1 }
  }
  if (first >= size) return { kind: 'invalid' }
  if (second == null) return { kind: 'range', start: first, end: size - 1 }
  if (second < first) return { kind: 'invalid' }
  return { kind: 'range', start: first, end: Math.min(second, size - 1) }
}

type Platform = NodeJS.Platform

/**
 * Ruta absoluta de disco local: `X:\…` o `X:/…` en Windows, `/…` en el resto. Rechaza UNC
 * (`\\host\share`), rutas de dispositivo (`\\.\`, `\\?\`) y rutas relativas o de unidad relativa.
 */
export function isLocalAbsolutePath(path: string, platform: Platform = process.platform): boolean {
  if (platform === 'win32') return /^[A-Za-z]:[\\/]/.test(path)
  return path.startsWith('/') && !path.startsWith('//')
}

const MAX_PATH_LENGTH = 32767
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/**
 * Valida la ruta pedida a `media://` y devuelve la ruta normalizada, o `null` si no se debe
 * servir: no cadena, NUL, no absoluta local, con segmento `..`, flujo alternativo NTFS (`:` tras
 * la unidad), nombre de dispositivo de Windows (CON, NUL, COM1…) o sin extensión de audio.
 * Que sea un archivo (no un directorio) y que exista lo comprueba quien la abre.
 */
export function validateMediaPath(path: unknown, platform: Platform = process.platform): string | null {
  if (typeof path !== 'string' || path.length === 0 || path.length > MAX_PATH_LENGTH) return null
  if (path.includes('\0')) return null
  if (!isLocalAbsolutePath(path, platform)) return null
  const flavor = platform === 'win32' ? win32 : posix
  const segments = path.split(platform === 'win32' ? /[\\/]/ : '/')
  if (segments.includes('..')) return null
  if (platform === 'win32') {
    if (path.slice(2).includes(':')) return null
    const base = segments[segments.length - 1]!
    if (WINDOWS_DEVICE.test(base.split('.')[0]!.trim())) return null
  }
  const normalized = flavor.normalize(path)
  if (!isLocalAbsolutePath(normalized, platform) || !isAudioFile(normalized)) return null
  return normalized
}

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  wma: 'audio/x-ms-wma'
}

/** Content-Type según la extensión (los demás tipos no se sirven). */
export function mimeFor(path: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  return MIME[ext] ?? 'application/octet-stream'
}
