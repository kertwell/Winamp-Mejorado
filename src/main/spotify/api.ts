import { isPlaylistId, isTrackId, type SpotifyPlaylist, type SpotifyTrack } from '@shared/spotify'

/** Tope de pistas por lista (y de "Canciones que te gustan"). */
export const MAX_TRACKS = 500
/** Tope de playlists del usuario. */
const MAX_PLAYLISTS = 500
/** Tope de páginas por pedido (por si Spotify devolviera páginas vacías con `next`). */
const MAX_PAGES = 20
const PAGE_SIZE = 50
const BASE = 'https://api.spotify.com/v1/'

export interface TokenSource {
  getToken(): Promise<string | null>
  /** Refresca a la fuerza (tras un 401). */
  refresh(): Promise<string | null>
}

export interface SpotifyApiDeps {
  fetch: typeof fetch
  auth: TokenSource
}

/** Error HTTP con el código, para decidir respaldos (404 en `/items`). */
class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 1000) : '')

/**
 * Lectura de listas y biblioteca (Web API). "Mejor esfuerzo": Spotify restringió las apps de
 * desarrollador nuevas y puede responder 403; en ese caso el control remoto (SMTC) sigue igual.
 */
export class SpotifyApi {
  constructor(private readonly deps: SpotifyApiDeps) {}

  async playlists(): Promise<SpotifyPlaylist[]> {
    const result: SpotifyPlaylist[] = []
    await this.paged(`${BASE}me/playlists?limit=${PAGE_SIZE}`, MAX_PLAYLISTS, (item) => {
      if (typeof item !== 'object' || item === null) return
      const p = item as Record<string, unknown>
      if (!isPlaylistId(p.id)) return
      // API nueva: `items.total`; anterior: `tracks.total`.
      const box = (p.items ?? p.tracks) as Record<string, unknown> | undefined
      const total = typeof box?.total === 'number' && Number.isFinite(box.total) ? Math.max(0, box.total) : 0
      result.push({ id: p.id, name: str(p.name) || p.id, total })
    }, () => result.length)
    return result.slice(0, MAX_PLAYLISTS)
  }

  /** Pistas de una playlist (máx. 500). Prueba `/items` y, si no existe, `/tracks`. */
  async tracks(playlistId: string): Promise<SpotifyTrack[]> {
    if (!isPlaylistId(playlistId)) throw new Error('Lista de Spotify no válida')
    try {
      return await this.trackPages(`${BASE}playlists/${playlistId}/items?limit=${PAGE_SIZE}`)
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return this.trackPages(`${BASE}playlists/${playlistId}/tracks?limit=${PAGE_SIZE}`)
      throw error
    }
  }

  /** "Canciones que te gustan" (máx. 500). */
  liked(): Promise<SpotifyTrack[]> {
    return this.trackPages(`${BASE}me/tracks?limit=${PAGE_SIZE}`)
  }

  private async trackPages(first: string): Promise<SpotifyTrack[]> {
    const result: SpotifyTrack[] = []
    await this.paged(first, MAX_TRACKS, (item) => {
      if (typeof item !== 'object' || item === null) return
      const wrapper = item as Record<string, unknown>
      const t = (wrapper.item ?? wrapper.track) as Record<string, unknown> | null | undefined
      if (typeof t !== 'object' || t === null) return
      if (t.is_local === true || (t.type !== undefined && t.type !== 'track') || !isTrackId(t.id)) return
      const artists = Array.isArray(t.artists) ? t.artists.map((a) => str((a as Record<string, unknown> | null)?.name)).filter((n) => n !== '') : []
      const ms = typeof t.duration_ms === 'number' && Number.isFinite(t.duration_ms) && t.duration_ms > 0 ? Math.round(t.duration_ms) : 0
      result.push({ id: t.id, title: str(t.name) || t.id, artist: artists.join(', '), durationMs: ms })
    }, () => result.length)
    return result.slice(0, MAX_TRACKS)
  }

  /** Recorre páginas siguiendo `next` (solo si apunta a api.spotify.com) hasta `max` elementos útiles. */
  private async paged(first: string, max: number, take: (item: unknown) => void, count: () => number): Promise<void> {
    let url: string | null = first
    for (let page = 0; url !== null && page < MAX_PAGES && count() < max; page++) {
      const body = (await this.get(url)) as Record<string, unknown> | null
      const items: unknown[] = Array.isArray(body?.items) ? body.items : []
      for (const item of items) take(item)
      const next = body?.next
      url = typeof next === 'string' && next.startsWith(BASE) ? next : null
    }
  }

  /** GET con Bearer: 401 → refresca una vez y reintenta; 403/429/otros → error legible. */
  private async get(url: string): Promise<unknown> {
    let token = await this.deps.auth.getToken()
    if (!token) throw new Error('Conecta tu cuenta de Spotify primero')
    let res = await this.fetchOnce(url, token)
    if (res.status === 401) {
      token = await this.deps.auth.refresh()
      if (!token) throw new Error('La sesión de Spotify caducó; vuelve a conectar')
      res = await this.fetchOnce(url, token)
      if (res.status === 401) throw new Error('La sesión de Spotify caducó; vuelve a conectar')
    }
    if (res.status === 403) throw new Error('Spotify restringió tu app; el control remoto sigue funcionando')
    if (res.status === 429) {
      const wait = Number(res.headers.get('Retry-After'))
      const seconds = Number.isFinite(wait) && wait > 0 ? Math.ceil(wait) : null
      throw new Error(seconds !== null ? `Spotify pide esperar ${seconds} s antes de reintentar` : 'Spotify pide esperar un momento antes de reintentar')
    }
    if (!res.ok) throw new HttpError(`Spotify respondió con un error (${res.status})`, res.status)
    try {
      return await res.json()
    } catch {
      throw new Error('Spotify devolvió una respuesta no válida')
    }
  }

  private async fetchOnce(url: string, token: string): Promise<Response> {
    try {
      return await this.deps.fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) })
    } catch {
      throw new Error('No se pudo conectar con Spotify')
    }
  }
}
