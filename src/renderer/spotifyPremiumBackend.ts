import type { BackendState, PlaybackBackend } from '@shared/playbackBackend'

const REQUIERE = 'Requiere Spotify Premium'

/** Esqueleto desactivado: reproducir dentro de la app exigiría Spotify Premium (Web Playback SDK). No se cablea a nada. */
export class SpotifyPremiumBackend implements PlaybackBackend {
  readonly id = 'spotify-premium'
  readonly available = false
  play(): Promise<void> { return Promise.reject(new Error(REQUIERE)) }
  pause(): Promise<void> { return Promise.reject(new Error(REQUIERE)) }
  next(): Promise<void> { return Promise.reject(new Error(REQUIERE)) }
  previous(): Promise<void> { return Promise.reject(new Error(REQUIERE)) }
  seek(_positionMs: number): Promise<void> { return Promise.reject(new Error(REQUIERE)) }
  setVolume(_percent: number): Promise<void> { return Promise.reject(new Error(REQUIERE)) }
  getState(): BackendState { return { playing: false, positionMs: 0, durationMs: 0, title: '', artist: '' } }
}
