import { pathFromMediaUrl } from './audio'
import { videoIdFromYtUrl } from './youtube'
import { spotifyIdFromUrl } from './spotify'

const YT_PREFIX = 'yt://'
/** Entradas `spotify://<id>` (origen `spotify-remote`: suenan en la app de escritorio de Spotify). */
const SPOTIFY_PREFIX = 'spotify:'

/** Metadatos guardados de un tema remoto (YouTube o Spotify). */
export interface YtTrackMeta {
  title: string
  artist: string
  durationMs: number
}
/**
 * Metadatos de los temas remotos de la lista. Clave: el videoId (11 caracteres) para `yt://` y
 * `spotify:<id>` (22 caracteres) para `spotify://`; no pueden chocar.
 */
export type YtTrackMetaMap = Record<string, YtTrackMeta>

/** Clave de metadatos de una entrada remota; null si es local o no es válida. */
export function remoteMetaKey(url: string): string | null {
  const yt = videoIdFromYtUrl(url)
  if (yt !== null) return yt
  const sp = spotifyIdFromUrl(url)
  return sp !== null ? `spotify:${sp}` : null
}

/**
 * Rutas de las pistas locales de la lista de Webamp, en orden y con duplicados. Solo se
 * conservan las URLs `media://` (las `blob:` de Eject/hotkey `L` y las `http` no sobreviven a un
 * reinicio, así que no se guardan).
 */
export function playlistPaths(urls: string[]): string[] {
  const paths: string[] = []
  for (const url of urls) {
    try {
      paths.push(pathFromMediaUrl(url))
    } catch {
      // No es media://local/…: se ignora.
    }
  }
  return paths
}

/**
 * Entradas persistibles de la lista, en orden y con duplicados: `media://` pasa a ruta absoluta,
 * `yt://<id>` (id válido) se deja igual y el resto (`blob:`, `http:`…) se descarta.
 */
export function playlistEntries(urls: string[]): string[] {
  const entries: string[] = []
  for (const url of urls) {
    if (url.startsWith(YT_PREFIX) || url.startsWith(SPOTIFY_PREFIX)) {
      if (remoteMetaKey(url) !== null) entries.push(url)
      continue
    }
    try {
      entries.push(pathFromMediaUrl(url))
    } catch {
      // No es media://local/…: se ignora.
    }
  }
  return entries
}

/**
 * Separa las entradas guardadas en rutas locales, `yt://` y `spotify://`, conservando el orden de
 * cada grupo. Solo `local` se comprueba en disco.
 */
export function splitPlaylistEntries(entries: string[]): { local: string[]; youtube: string[]; spotify: string[] } {
  const local: string[] = []
  const youtube: string[] = []
  const spotify: string[] = []
  for (const entry of entries) (entry.startsWith(YT_PREFIX) ? youtube : entry.startsWith(SPOTIFY_PREFIX) ? spotify : local).push(entry)
  return { local, youtube, spotify }
}

/** Entrada remota (no es un archivo): `yt://` o `spotify:`. */
export function isRemoteEntry(entry: string): boolean {
  return entry.startsWith(YT_PREFIX) || entry.startsWith(SPOTIFY_PREFIX)
}

/** Tope de entradas aceptadas al guardar/restaurar la lista. */
export const MAX_PLAYLIST = 20_000

/**
 * Valida una lista de entradas (rutas, `yt://<id>` o `spotify://<id>`) que llega por IPC o de los ajustes: `null` si
 * no es un arreglo; si no, descarta una por una las entradas inválidas (no-string, vacías, con NUL,
 * demasiado largas, `yt://` con id malo) y recorta a `max`. Así un ajuste corrupto o editado a mano
 * no borra toda la lista por una sola entrada mala.
 */
export function sanitizePaths(input: unknown, max = MAX_PLAYLIST): string[] | null {
  if (!Array.isArray(input)) return null
  const valid: string[] = []
  for (const item of input) {
    if (valid.length >= max) break
    if (typeof item !== 'string' || item === '' || item.length > 32_767 || item.includes('\0')) continue
    if (isRemoteEntry(item) && remoteMetaKey(item) === null) continue
    valid.push(item)
  }
  return valid
}

const META_TEXT_MAX = 1_000

/**
 * Metadatos remotos (YouTube y Spotify) válidos para las entradas dadas: solo ids presentes en `entries` (poda los
 * de temas que ya no están) y campos bien formados; lo demás se ignora. Orden: el de `entries`.
 */
export function sanitizeYtTracks(input: unknown, entries: string[]): YtTrackMetaMap {
  const result: YtTrackMetaMap = {}
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return result
  const source = input as Record<string, unknown>
  for (const entry of entries) {
    const id = remoteMetaKey(entry)
    if (id === null || id in result || !Object.prototype.hasOwnProperty.call(source, id)) continue
    const meta = source[id]
    if (typeof meta !== 'object' || meta === null) continue
    const { title, artist, durationMs } = meta as Record<string, unknown>
    if (typeof title !== 'string' || typeof artist !== 'string') continue
    const ms = typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0 ? Math.round(durationMs) : 0
    result[id] = { title: title.slice(0, META_TEXT_MAX), artist: artist.slice(0, META_TEXT_MAX), durationMs: ms }
  }
  return result
}

/** Lo que el guardador necesita de cada pista de Webamp (`PlaylistTrack` lo cumple). */
export interface SaverTrack {
  url: string
  title?: string
  artist?: string
  defaultName?: string | null
  /** Segundos. */
  duration?: number | null
}

/** Metadatos de los `yt://` y `spotify://` de la lista (primera aparición de cada id), tomados de Webamp. */
export function ytMetaFromTracks(tracks: SaverTrack[]): YtTrackMetaMap {
  const result: YtTrackMetaMap = {}
  for (const track of tracks) {
    const id = remoteMetaKey(track.url)
    if (id === null || id in result) continue
    const seconds = track.duration
    result[id] = {
      title: track.title || track.defaultName || '',
      artist: track.artist || '',
      durationMs: typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0
    }
  }
  return result
}

export interface PlaylistSaverOptions {
  save: (entries: string[], ytTracks: YtTrackMetaMap) => void
  /** Variante síncrona para `flush` (cierre de la página); por defecto usa `save`. */
  saveSync?: (entries: string[], ytTracks: YtTrackMetaMap) => void
  /** Espera antes de guardar tras un cambio (ms). */
  delay?: number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export interface PlaylistSaver {
  /**
   * Termina la restauración: hasta entonces `change` no guarda nada (la lista de Webamp arranca
   * vacía y pisaría la guardada). `saved`/`savedYt` es lo ya guardado, para no reescribirlo igual.
   */
  markReady(saved: string[], savedYt?: YtTrackMetaMap): void
  /** Notifica la lista actual (pistas de Webamp); guarda con debounce solo si cambió. */
  change(tracks: SaverTrack[]): void
  /** Guarda ya lo pendiente (descarga de la página). */
  flush(): void
}

/** Lógica pura del guardado: compuerta de arranque, debounce y comparación con lo guardado. */
export function createPlaylistSaver(options: PlaylistSaverOptions): PlaylistSaver {
  const delay = options.delay ?? 500
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  let ready = false
  let savedKey = ''
  let pending: { entries: string[]; yt: YtTrackMetaMap } | null = null
  let timer: unknown

  // Claves de los metadatos ordenadas: el orden de inserción no debe contar como cambio.
  const key = (entries: string[], yt: YtTrackMetaMap): string =>
    JSON.stringify([entries, Object.keys(yt).sort().map((id) => [id, yt[id]])])
  const write = (sync = false): void => {
    timer = undefined
    if (pending === null) return
    const { entries, yt } = pending
    pending = null
    if (key(entries, yt) === savedKey) return
    savedKey = key(entries, yt)
    ;(sync && options.saveSync ? options.saveSync : options.save)(entries, yt)
  }

  return {
    markReady(saved, savedYt = {}) {
      ready = true
      savedKey = key(saved, savedYt)
    },
    change(tracks) {
      if (!ready) return
      const entries = playlistEntries(tracks.map((track) => track.url))
      pending = { entries, yt: sanitizeYtTracks(ytMetaFromTracks(tracks), entries) }
      if (timer !== undefined) clearTimer(timer)
      timer = setTimer(() => write(), delay)
    },
    flush() {
      if (timer !== undefined) clearTimer(timer)
      write(true)
    }
  }
}
