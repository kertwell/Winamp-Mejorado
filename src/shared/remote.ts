/**
 * Control remoto del reproductor (lo usa el agente de Yakumo Deck por HTTP local).
 * Lista CERRADA de acciones: nada fuera de esta lista se ejecuta jamás.
 */
export const REMOTE_ACTIONS = ['play', 'pause', 'toggle', 'stop', 'next', 'prev', 'vol_up', 'vol_down', 'mute'] as const

export type RemoteAction = (typeof REMOTE_ACTIONS)[number]

export function isRemoteAction(value: unknown): value is RemoteAction {
  return typeof value === 'string' && (REMOTE_ACTIONS as readonly string[]).includes(value)
}

/** Lo que el renderer informa sobre lo que suena. */
export interface RemoteState {
  playing: boolean
  /** `stopped` si no hay nada cargado o se detuvo; `paused` si está en pausa. */
  status: 'playing' | 'paused' | 'stopped'
  title: string
  artist: string
  /** Segundos. */
  position: number
  duration: number
  /** 0-100. */
  volume: number
  muted: boolean
}

export const EMPTY_REMOTE_STATE: RemoteState = {
  playing: false,
  status: 'stopped',
  title: '',
  artist: '',
  position: 0,
  duration: 0,
  volume: 0,
  muted: false
}

const clamp = (value: unknown, min: number, max: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min

/** El estado viene del renderer: se acota y se recorta antes de servirlo o guardarlo. */
export function sanitizeRemoteState(value: unknown): RemoteState {
  if (!value || typeof value !== 'object') return { ...EMPTY_REMOTE_STATE }
  const o = value as Record<string, unknown>
  const status = o['status'] === 'playing' || o['status'] === 'paused' ? o['status'] : 'stopped'
  return {
    playing: status === 'playing',
    status,
    title: typeof o['title'] === 'string' ? o['title'].slice(0, 200) : '',
    artist: typeof o['artist'] === 'string' ? o['artist'].slice(0, 120) : '',
    position: clamp(o['position'], 0, 1e6),
    duration: clamp(o['duration'], 0, 1e6),
    volume: Math.round(clamp(o['volume'], 0, 100)),
    muted: o['muted'] === true
  }
}

/** Siguiente volumen (0-100) para vol_up / vol_down. */
export function stepVolume(current: number, direction: 1 | -1, step = 10): number {
  return Math.round(clamp(current + direction * step, 0, 100))
}
