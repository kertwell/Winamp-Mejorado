import { describe, expect, it, vi } from 'vitest'
import { installSpotifyMedia } from './spotifyMedia'

const SA = '4uLU6hMCjMI75M1A2tKUQC'

function setup(playImpl: (id: string) => Promise<void> = async () => undefined) {
  const calls: string[] = []
  const media = {
    loadFromUrl: vi.fn(async (url: string, autoPlay: boolean) => void calls.push(`load ${url} ${autoPlay}`)),
    play: vi.fn(async () => void calls.push('play')),
    pause: vi.fn(() => void calls.push('pause')),
    stop: vi.fn(() => void calls.push('stop')),
    seekToPercentComplete: vi.fn((p: number) => void calls.push(`seek ${p}`)),
    timeElapsed: vi.fn(() => 42),
    duration: vi.fn(() => 99)
  }
  const deferred: (() => void)[] = []
  const webamp = { media, stop: vi.fn() }
  const play = vi.fn(playImpl)
  const notify = vi.fn()
  const off = installSpotifyMedia(webamp, { play, notify, defer: (fn) => deferred.push(fn) })
  const flush = async (): Promise<void> => {
    await Promise.resolve()
    await Promise.resolve()
    while (deferred.length) deferred.shift()!()
  }
  return { media, webamp, play, notify, calls, flush, off }
}

describe('installSpotifyMedia', () => {
  it('doble clic (autoPlay) en spotify:// → abre la app, silencia el audio propio y deja Webamp en stop', async () => {
    const s = setup()
    await s.media.loadFromUrl(`spotify://${SA}`, true)
    expect(s.play).toHaveBeenCalledWith(SA)
    expect(s.calls).toEqual(['stop']) // nunca se carga la URL en el audio de Webamp
    await s.flush()
    expect(s.webamp.stop).toHaveBeenCalledTimes(1)
    expect(s.media.timeElapsed()).toBe(0)
    expect(s.media.duration()).toBe(0)
  })

  it('sin autoPlay (Siguiente con Webamp parado) no abre Spotify', async () => {
    const s = setup()
    await s.media.loadFromUrl(`spotify://${SA}`, false)
    await s.flush()
    expect(s.play).not.toHaveBeenCalled()
    expect(s.webamp.stop).not.toHaveBeenCalled()
  })

  it('Play con una entrada de Spotify cargada la vuelve a abrir (no suena el tema local anterior)', async () => {
    const s = setup()
    await s.media.loadFromUrl(`spotify://${SA}`, false)
    await s.media.play()
    expect(s.play).toHaveBeenCalledWith(SA)
    expect(s.calls).not.toContain('play')
    await s.media.seekToPercentComplete(50)
    expect(s.calls).not.toContain('seek 50')
  })

  it('las demás URLs pasan al audio de siempre', async () => {
    const s = setup()
    await s.media.loadFromUrl(`spotify://${SA}`, false)
    await s.media.loadFromUrl('media://local/C%3A/a.mp3', true)
    await s.media.play()
    expect(s.calls).toEqual(['stop', 'load media://local/C%3A/a.mp3 true', 'play'])
    expect(s.media.timeElapsed()).toBe(42)
  })

  it('si la app no abre, avisa y Webamp queda parado', async () => {
    const s = setup(async () => {
      throw new Error('No se pudo abrir Spotify')
    })
    await s.media.loadFromUrl(`spotify://${SA}`, true)
    await s.flush()
    expect(s.notify).toHaveBeenCalledWith(expect.stringContaining('No se pudo abrir Spotify'))
    expect(s.webamp.stop).toHaveBeenCalled()
  })

  it('spotify:// con id inválido no se carga en el audio ni abre nada', async () => {
    const s = setup()
    await s.media.loadFromUrl('spotify://x:y;rm', true)
    await s.flush()
    expect(s.play).not.toHaveBeenCalled()
    expect(s.calls).toEqual(['stop'])
    expect(s.notify).toHaveBeenCalled()
  })

  it('desinstalar devuelve los métodos anteriores', async () => {
    const s = setup()
    s.off()
    await s.media.loadFromUrl(`spotify://${SA}`, true)
    expect(s.play).not.toHaveBeenCalled()
  })
})
