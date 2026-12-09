import { describe, expect, it, vi } from 'vitest'
import type { AppSession } from './appRemote'
import { RemoteAppBackend } from './playbackBackend'
import { SpotifyPremiumBackend } from '../renderer/spotifyPremiumBackend'

const session = (app: AppSession['app'], over: Partial<AppSession> = {}): AppSession => ({
  app, title: 'T', artist: 'A', album: 'L', isPlaying: true, positionMs: 1000, durationMs: 5000, canSeek: true, ...over
})

describe('RemoteAppBackend', () => {
  it('play() llama send(app, "play")', async () => {
    const send = vi.fn().mockResolvedValue(undefined)
    const b = new RemoteAppBackend('spotify', { send, seek: vi.fn(), sessions: () => [] })
    await b.play()
    expect(send).toHaveBeenCalledWith('spotify', 'play')
  })
  it('pause/next/previous mapean a su orden', async () => {
    const send = vi.fn().mockResolvedValue(undefined)
    const b = new RemoteAppBackend('applemusic', { send, seek: vi.fn(), sessions: () => [] })
    await b.pause(); await b.next(); await b.previous()
    expect(send.mock.calls).toEqual([['applemusic', 'pause'], ['applemusic', 'next'], ['applemusic', 'previous']])
  })
  it('seek usa appSeek con la posición', async () => {
    const seek = vi.fn().mockResolvedValue(undefined)
    const b = new RemoteAppBackend('spotify', { send: vi.fn(), seek, sessions: () => [] })
    await b.seek(1234)
    expect(seek).toHaveBeenCalledWith('spotify', 1234)
  })
  it('getState refleja la sesión de su app y no la de otra', () => {
    const sessions = [session('applemusic', { title: 'Otra' }), session('spotify', { title: 'Mía', artist: 'Yo', positionMs: 42, durationMs: 99 })]
    const b = new RemoteAppBackend('spotify', { send: vi.fn(), seek: vi.fn(), sessions: () => sessions })
    expect(b.getState()).toEqual({ playing: true, positionMs: 42, durationMs: 99, title: 'Mía', artist: 'Yo' })
  })
  it('sin sesión: playing=false y ceros', () => {
    const b = new RemoteAppBackend('spotify', { send: vi.fn(), seek: vi.fn(), sessions: () => [session('applemusic')] })
    expect(b.getState()).toEqual({ playing: false, positionMs: 0, durationMs: 0, title: '', artist: '' })
  })
  it('setVolume rechaza', async () => {
    const b = new RemoteAppBackend('spotify', { send: vi.fn(), seek: vi.fn(), sessions: () => [] })
    await expect(b.setVolume(50)).rejects.toThrow('El volumen se controla en la app')
  })
})

describe('SpotifyPremiumBackend', () => {
  it('no está disponible y cada método rechaza', async () => {
    const b = new SpotifyPremiumBackend()
    expect(b.available).toBe(false)
    for (const p of [b.play(), b.pause(), b.next(), b.previous(), b.seek(1), b.setVolume(1)]) {
      await expect(p).rejects.toThrow('Requiere Spotify Premium')
    }
    expect(b.getState().playing).toBe(false)
  })
})
