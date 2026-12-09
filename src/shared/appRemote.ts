/** Control de las apps de escritorio de Spotify y Apple Music vía SMTC (tipos y validación compartidos). */

export type AppTarget = 'spotify' | 'applemusic'
export const APP_TARGETS: readonly AppTarget[] = ['spotify', 'applemusic']
export const isAppTarget = (v: unknown): v is AppTarget => typeof v === 'string' && (APP_TARGETS as readonly string[]).includes(v)

export type AppCommand = 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'stop'
export const APP_COMMANDS: readonly AppCommand[] = ['play', 'pause', 'toggle', 'next', 'previous', 'stop']
export const isAppCommand = (v: unknown): v is AppCommand => typeof v === 'string' && (APP_COMMANDS as readonly string[]).includes(v)

export interface AppSession {
  app: AppTarget
  title: string
  artist: string
  album: string
  isPlaying: boolean
  positionMs: number
  durationMs: number
  canSeek: boolean
}

export type HelperMessage = { type: 'sessions'; sessions: AppSession[] } | { type: 'result'; id: number; ok: boolean; error?: string }

/** Líneas del helper más largas que esto se descartan (p. ej. miniaturas base64). */
export const MAX_HELPER_LINE = 512 * 1024

export type Validated<T> = ({ ok: true } & T) | { ok: false; error: string }

/** Valida los argumentos IPC de `app:send` (app + orden de la lista cerrada). */
export function validateAppSend(app: unknown, cmd: unknown): Validated<{ app: AppTarget; cmd: AppCommand }> {
  if (!isAppTarget(app) || !isAppCommand(cmd)) return { ok: false, error: 'Orden no válida' }
  return { ok: true, app, cmd }
}

/** Valida los argumentos IPC de `app:seek`: posición finita, >= 0 y <= MAX_SAFE_INTEGER. */
export function validateAppSeek(app: unknown, positionMs: unknown): Validated<{ app: AppTarget; positionMs: number }> {
  if (!isAppTarget(app)) return { ok: false, error: 'Orden no válida' }
  if (typeof positionMs !== 'number' || !Number.isFinite(positionMs) || positionMs < 0 || positionMs > Number.MAX_SAFE_INTEGER) {
    return { ok: false, error: 'Posición no válida' }
  }
  return { ok: true, app, positionMs }
}

/** Deduce la app a partir del AppUserModelId de la sesión SMTC. */
export function matchAppTarget(appUserModelId: string): AppTarget | null {
  const id = String(appUserModelId).toLowerCase()
  if (id.includes('spotify')) return 'spotify'
  if (id.includes('applemusic') || id.includes('apple music') || id.includes('itunes')) return 'applemusic'
  return null
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)

/** Interpreta una línea del helper; devuelve `null` si es inválida, demasiado larga o desconocida. */
export function parseHelperLine(line: string): HelperMessage | null {
  if (line.length > MAX_HELPER_LINE) return null
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null) return null
  const obj = raw as Record<string, unknown>
  if (obj.type === 'result') {
    if (typeof obj.id !== 'number' || !Number.isFinite(obj.id)) return null
    const msg: HelperMessage = { type: 'result', id: obj.id, ok: obj.ok === true }
    if (typeof obj.error === 'string' && obj.error) msg.error = obj.error
    return msg
  }
  if (obj.type === 'sessions') {
    const list = Array.isArray(obj.sessions) ? obj.sessions : []
    const sessions: AppSession[] = []
    for (const item of list) {
      if (typeof item !== 'object' || item === null) continue
      const s = item as Record<string, unknown>
      const app = matchAppTarget(str(s.appId))
      if (!app) continue
      sessions.push({
        app,
        title: str(s.title),
        artist: str(s.artist),
        album: str(s.album),
        isPlaying: s.isPlaying === true,
        positionMs: num(s.positionMs),
        durationMs: num(s.durationMs),
        canSeek: s.canSeek === true
      })
    }
    return { type: 'sessions', sessions }
  }
  return null
}
