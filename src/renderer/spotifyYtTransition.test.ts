import { afterEach, describe, expect, it, vi } from 'vitest'
import type Webamp from 'webamp'
import type { YtPlayerState } from '@shared/types'
import { installYouTubeMedia } from './youtubeMedia'
import { installSpotifyMedia } from './spotifyMedia'

const YT = 'dQw4w9WgXcQ'
const SP = '4uLU6hMCjMI75M1A2tKUQC'

/** Webamp mínimo con la forma de `Media` que usan las dos envolturas. */
function fakeWebamp() {
  const events: string[] = []
  const media = {
    _emitter: { trigger: (event: string) => void events.push(event) },
    loadFromUrl: vi.fn(async (_url: string, _autoPlay: boolean) => undefined),
    play: vi.fn(async () => undefined),
    pause: vi.fn(),
    stop: vi.fn(),
    seekToPercentComplete: vi.fn(),
    timeElapsed: () => 0,
    duration: () => 0,
    setVolume: vi.fn()
  }
  const state = { media: { volume: 75, status: 'STOPPED' }, playlist: { currentTrack: null } }
  const webamp = {
    media,
    store: { getState: () => state, subscribe: () => () => undefined, dispatch: vi.fn() },
    getPlaylistTracks: () => [],
    getMediaStatus: () => state.media.status,
    nextTrack: vi.fn(),
    stop: vi.fn()
  }
  return { webamp, media, events }
}

function fakeApi() {
  let listener: ((s: YtPlayerState) => void) | null = null
  const unsubscribe = vi.fn(() => {
    listener = null
  })
  const api = {
    ytLoad: vi.fn(async () => undefined),
    ytPlay: vi.fn(async () => undefined),
    ytPause: vi.fn(async () => undefined),
    ytStop: vi.fn(async () => undefined),
    ytSetVideoTitle: vi.fn(async () => undefined),
    ytSeek: vi.fn(async () => undefined),
    ytSetVolume: vi.fn(async () => undefined),
    ytSetEq: vi.fn(async () => undefined),
    onYtState: vi.fn((cb: (s: YtPlayerState) => void) => {
      listener = cb
      return unsubscribe
    })
  }
  return { api, unsubscribe, emitState: (s: YtPlayerState) => listener?.(s), hasListener: () => listener !== null }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('YouTube → Spotify con la envoltura real de YouTube', () => {
  it('sale de YouTube del todo: sin suscripción, sin vigilante "no respondió" y sin avances tardíos', async () => {
    vi.useFakeTimers()
    const { webamp, media, events } = fakeWebamp()
    const yt = fakeApi()
    vi.stubGlobal('window', { api: yt.api })
    const notify = vi.fn()
    const handle = installYouTubeMedia(webamp as unknown as Webamp, notify)
    const play = vi.fn(async () => undefined)
    installSpotifyMedia(webamp, { play, notify, silence: handle.leave, defer: (fn) => void setTimeout(fn, 0) })

    // Suena un tema de YouTube (cargado, aceptando muestras, vigilante de arranque armado).
    await media.loadFromUrl(`yt://${YT}`, true)
    await vi.advanceTimersByTimeAsync(10)
    expect(yt.hasListener()).toBe(true)

    // Doble clic en una entrada de Spotify.
    await media.loadFromUrl(`spotify://${SP}`, true)
    expect(play).toHaveBeenCalledWith(SP)
    expect(yt.unsubscribe).toHaveBeenCalled()
    expect(yt.api.ytStop).toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(10)
    expect(webamp.stop).toHaveBeenCalled()

    // Pasa el tiempo del vigilante de arranque (25 s) y del de cortes: ningún aviso de YouTube.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(notify).not.toHaveBeenCalled()
    // Una muestra tardía de "terminado" no hace avanzar la lista (ya no hay suscripción).
    events.length = 0
    yt.emitState({ videoId: YT, state: 'ended', positionMs: 1, durationMs: 1, ad: false, hasVideo: false })
    expect(events).not.toContain('ended')
    expect(webamp.nextTrack).not.toHaveBeenCalled()
  })

  it('sin `silence` (solo stop) YouTube seguiría siendo el origen: por eso la app pasa `leave`', async () => {
    vi.useFakeTimers()
    const { webamp, media } = fakeWebamp()
    const yt = fakeApi()
    vi.stubGlobal('window', { api: yt.api })
    installYouTubeMedia(webamp as unknown as Webamp, vi.fn())
    installSpotifyMedia(webamp, { play: vi.fn(async () => undefined), notify: vi.fn(), defer: () => undefined })
    await media.loadFromUrl(`yt://${YT}`, true)
    await vi.advanceTimersByTimeAsync(10)
    await media.loadFromUrl(`spotify://${SP}`, true)
    expect(yt.unsubscribe).not.toHaveBeenCalled()
  })
})
