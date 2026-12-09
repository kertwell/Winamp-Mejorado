import { describe, expect, it } from 'vitest'
import type { AppSession } from './appRemote'
import { nextRemoteActive, pickRemoteSession, routeTransport } from './remoteTransport'

const session = (over: Partial<AppSession> = {}): AppSession => ({
  app: 'spotify', title: 'Tema', artist: 'Artista', album: '', isPlaying: false, positionMs: 0, durationMs: 1000, canSeek: true, ...over
})

describe('pickRemoteSession', () => {
  it('prefiere la que suena', () => {
    const a = session({ app: 'spotify' })
    const b = session({ app: 'applemusic', isPlaying: true })
    expect(pickRemoteSession([a, b])).toBe(b)
  })
  it('si ninguna suena, la primera con pista', () => {
    const empty = session({ title: '', artist: '' })
    const a = session({ app: 'applemusic' })
    expect(pickRemoteSession([empty, a])).toBe(a)
  })
  it('sin sesiones útiles, null', () => {
    expect(pickRemoteSession([])).toBeNull()
    expect(pickRemoteSession([session({ title: '', artist: '' })])).toBeNull()
  })
})

describe('nextRemoteActive', () => {
  it('se enciende cuando la app remota suena y Webamp está detenido', () => {
    expect(nextRemoteActive(false, 'STOPPED', session({ isPlaying: true }))).toBe(true)
  })
  it('se mantiene en pausa tras haber sonado', () => {
    expect(nextRemoteActive(true, 'STOPPED', session())).toBe(true)
  })
  it('no se enciende con la app pausada si nunca sonó', () => {
    expect(nextRemoteActive(false, 'STOPPED', session())).toBe(false)
  })
  it('se apaga cuando Webamp reproduce o la sesión desaparece', () => {
    expect(nextRemoteActive(true, 'PLAYING', session({ isPlaying: true }))).toBe(false)
    expect(nextRemoteActive(true, 'STOPPED', null)).toBe(false)
  })
})

describe('routeTransport', () => {
  const playing = session({ isPlaying: true })
  const paused = session()
  it('con la app sonando: next/previous/pause/stop van a la app', () => {
    expect(routeTransport('next', 'STOPPED', playing, true)).toBe('next')
    expect(routeTransport('previous', 'STOPPED', playing, true)).toBe('previous')
    expect(routeTransport('pause', 'STOPPED', playing, true)).toBe('pause')
    expect(routeTransport('stop', 'STOPPED', playing, true)).toBe('pause')
  })
  it('Play con la app ya sonando se traga el clic', () => {
    expect(routeTransport('play', 'STOPPED', playing, true)).toBe('none')
  })
  it('con la app en pausa y control activo, Play la reanuda', () => {
    expect(routeTransport('play', 'STOPPED', paused, true)).toBe('play')
    expect(routeTransport('pause', 'STOPPED', paused, true)).toBe('none')
  })
  it('sin control activo y la app en pausa, todo es de Webamp', () => {
    expect(routeTransport('play', 'STOPPED', paused, false)).toBeNull()
  })
  it('si Webamp suena o está en pausa, es de Webamp', () => {
    expect(routeTransport('next', 'PLAYING', playing, true)).toBeNull()
    expect(routeTransport('play', 'PAUSED', playing, true)).toBeNull()
  })
  it('sin app remota, es de Webamp', () => {
    expect(routeTransport('next', 'STOPPED', null, true)).toBeNull()
  })
})
