import type Webamp from 'webamp'
import { isTrackId, spotifyUrl, type SpotifyTrack } from '@shared/spotify'
import type { UrlTrack } from './youtubeAdd'

/** Lo que se necesita de Webamp para agregar (permite probar con uno falso). */
export type SpotifyAppender = {
  appendTracks: (tracks: UrlTrack[]) => void
  getPlaylistTracks: () => readonly { url: string }[]
}

/**
 * Pista de Webamp para un tema de Spotify (`spotify://<id>`, origen `spotify-remote`). Con
 * `duration` (s) para que Webamp no intente leer la URL. Webamp la muestra como "Artista - Título".
 */
export function spotifyWebampTrack(t: SpotifyTrack): UrlTrack {
  return {
    url: spotifyUrl(t.id),
    ...(t.durationMs > 0 ? { duration: Math.round(t.durationMs / 1000) } : {}),
    metaData: { artist: t.artist, title: t.title }
  }
}

/**
 * Agrega temas de Spotify al final de la lista (sin reproducir ni reemplazar) omitiendo los que ya
 * están (así pulsar dos veces "Agregar al final" no duplica). Devuelve cuántos agregó.
 */
export function addSpotify(webamp: SpotifyAppender | Pick<Webamp, 'appendTracks' | 'getPlaylistTracks'>, tracks: SpotifyTrack[]): number {
  const present = new Set(webamp.getPlaylistTracks().map((t) => t.url))
  const fresh: UrlTrack[] = []
  for (const track of tracks) {
    if (!isTrackId(track.id)) continue
    const url = spotifyUrl(track.id)
    if (present.has(url)) continue
    present.add(url)
    fresh.push(spotifyWebampTrack(track))
  }
  if (fresh.length > 0) webamp.appendTracks(fresh)
  return fresh.length
}
