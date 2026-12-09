import { ytWebampTrack, type UrlTrack } from './youtubeAdd'
import { spotifyWebampTrack } from './spotifyAdd'
import { mediaUrl, titleFromPath } from '@shared/audio'
import { videoIdFromYtUrl } from '@shared/youtube'
import { spotifyIdFromUrl } from '@shared/spotify'
import type { YtTrackMetaMap } from '@shared/playlist'

type WebampTrack = UrlTrack

/**
 * Pistas de Webamp para restaurar la lista guardada, en el orden original (local, YouTube y
 * Spotify intercalados) para agregarlas de una sola vez. Las rutas locales en `missing` se omiten;
 * los temas remotos usan los metadatos guardados (sin ellos, el id como título y sin duración).
 */
export function restoredTracks(entries: string[], missing: ReadonlySet<string>, ytMeta: YtTrackMetaMap): WebampTrack[] {
  const tracks: WebampTrack[] = []
  for (const entry of entries) {
    const id = videoIdFromYtUrl(entry)
    const spotifyId = id === null ? spotifyIdFromUrl(entry) : null
    if (id !== null) {
      const meta = ytMeta[id]
      tracks.push(ytWebampTrack({ id, title: meta?.title || id, artist: meta?.artist ?? '', durationMs: meta?.durationMs ?? 0 }))
    } else if (spotifyId !== null) {
      const meta = ytMeta[`spotify:${spotifyId}`]
      tracks.push(spotifyWebampTrack({ id: spotifyId, title: meta?.title || spotifyId, artist: meta?.artist ?? '', durationMs: meta?.durationMs ?? 0 }))
    } else if (!missing.has(entry) && !entry.startsWith('spotify:')) {
      tracks.push({ url: mediaUrl(entry), metaData: { artist: '', title: titleFromPath(entry) } })
    }
  }
  return tracks
}
