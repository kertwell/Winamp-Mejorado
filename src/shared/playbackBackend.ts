import type { AppCommand, AppSession, AppTarget } from './appRemote'

/** Estado mínimo que cualquier backend de reproducción sabe informar. */
export interface BackendState {
  playing: boolean
  positionMs: number
  durationMs: number
  title: string
  artist: string
}

/** Enchufe común para controlar una fuente de reproducción. */
export interface PlaybackBackend {
  readonly id: string
  readonly available: boolean
  play(): Promise<void>
  pause(): Promise<void>
  next(): Promise<void>
  previous(): Promise<void>
  seek(positionMs: number): Promise<void>
  setVolume(percent: number): Promise<void>
  getState(): BackendState
}

export interface RemoteAppApi {
  send(app: AppTarget, cmd: AppCommand): Promise<void>
  seek(app: AppTarget, positionMs: number): Promise<void>
  /** Últimas sesiones conocidas (síncrono; la UI las mantiene al día con onAppChange). */
  sessions(): AppSession[]
}

/** Control remoto de la app de escritorio (Spotify / Apple Music) vía SMTC. El sonido sale de esa app. */
export class RemoteAppBackend implements PlaybackBackend {
  readonly id: string
  readonly available = true

  constructor(
    private readonly app: AppTarget,
    private readonly api: RemoteAppApi
  ) {
    this.id = `remote-${app}`
  }

  play(): Promise<void> { return this.api.send(this.app, 'play') }
  pause(): Promise<void> { return this.api.send(this.app, 'pause') }
  next(): Promise<void> { return this.api.send(this.app, 'next') }
  previous(): Promise<void> { return this.api.send(this.app, 'previous') }
  seek(positionMs: number): Promise<void> { return this.api.seek(this.app, positionMs) }
  setVolume(_percent: number): Promise<void> { return Promise.reject(new Error('El volumen se controla en la app')) }

  getState(): BackendState {
    const s = this.api.sessions().find((x) => x.app === this.app)
    if (!s) return { playing: false, positionMs: 0, durationMs: 0, title: '', artist: '' }
    return { playing: s.isPlaying, positionMs: s.positionMs, durationMs: s.durationMs, title: s.title, artist: s.artist }
  }
}
