import type Webamp from 'webamp'
import type { YtTrack } from '@shared/types'
import { ytUrl } from '@shared/youtube'

/** Lo único que se necesita de Webamp (permite probar con uno falso). */
export type TrackAppender = Pick<Webamp, 'appendTracks'>

/** "Artista - Título" (solo el título si no hay artista). */
export function trackLabel(t: YtTrack): string {
  const artist = t.artist.trim()
  return artist === '' ? t.title : `${artist} - ${t.title}`
}

/** m:ss o h:mm:ss; cadena vacía si la duración se desconoce. */
export function formatDuration(ms: number): string {
  if (!(ms > 0)) return ''
  const total = Math.round(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

/** Pista de Webamp para un tema de YouTube: con `duration` (s) para que no lea la URL `yt://`. */
export type UrlTrack = Extract<Parameters<TrackAppender['appendTracks']>[0][number], { url: string }>

export function ytWebampTrack(t: YtTrack): UrlTrack {
  return {
    url: ytUrl(t.id),
    ...(t.durationMs > 0 ? { duration: Math.round(t.durationMs / 1000) } : {}),
    metaData: { artist: t.artist, title: t.title, ...(t.album ? { album: t.album } : {}) }
  }
}

/** Agrega pistas de YouTube al final de la lista de Webamp (sin reproducir ni reemplazar). */
export function addYouTube(webamp: TrackAppender, tracks: YtTrack[]): void {
  if (tracks.length === 0) return
  webamp.appendTracks(tracks.map(ytWebampTrack))
}
