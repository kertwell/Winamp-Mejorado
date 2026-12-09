import { describe, expect, it } from 'vitest'
import { APP_TARGETS, isAppCommand, isAppTarget, matchAppTarget, parseHelperLine, validateAppSeek, validateAppSend } from './appRemote'

describe('matchAppTarget', () => {
  it('reconoce Spotify y Apple Music', () => {
    expect(matchAppTarget('SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify')).toBe('spotify')
    expect(matchAppTarget('AppleInc.AppleMusicWin_nzyj5cx40ttqa!App')).toBe('applemusic')
    expect(matchAppTarget('Apple Music')).toBe('applemusic')
    expect(matchAppTarget('AppleInc.iTunes_x!iTunes')).toBe('applemusic')
  })
  it('no distingue mayúsculas', () => {
    expect(matchAppTarget('spotify.exe')).toBe('spotify')
    expect(matchAppTarget('APPLEMUSIC')).toBe('applemusic')
  })
  it('otras apps -> null', () => {
    expect(matchAppTarget('Chrome')).toBeNull()
    expect(matchAppTarget('')).toBeNull()
  })
})

describe('guardas', () => {
  it('isAppTarget / APP_TARGETS', () => {
    expect(APP_TARGETS).toEqual(['spotify', 'applemusic'])
    expect(isAppTarget('spotify')).toBe(true)
    expect(isAppTarget('tidal')).toBe(false)
    expect(isAppTarget(3)).toBe(false)
  })
  it('isAppCommand solo acepta la lista cerrada', () => {
    for (const c of ['play', 'pause', 'toggle', 'next', 'previous', 'stop']) expect(isAppCommand(c)).toBe(true)
    expect(isAppCommand('rm -rf')).toBe(false)
    expect(isAppCommand('seek')).toBe(false)
    expect(isAppCommand(undefined)).toBe(false)
  })
})

describe('parseHelperLine', () => {
  it('parsea sesiones válidas', () => {
    const line = JSON.stringify({
      type: 'sessions',
      sessions: [{ appId: 'SpotifyAB.SpotifyMusic_x!Spotify', title: 'T', artist: 'A', album: 'B', isPlaying: true, positionMs: 5, durationMs: 10, canSeek: true }]
    })
    expect(parseHelperLine(line)).toEqual({
      type: 'sessions',
      sessions: [{ app: 'spotify', title: 'T', artist: 'A', album: 'B', isPlaying: true, positionMs: 5, durationMs: 10, canSeek: true }]
    })
  })
  it('parsea result', () => {
    expect(parseHelperLine('{"type":"result","id":3,"ok":false,"error":"x"}')).toEqual({ type: 'result', id: 3, ok: false, error: 'x' })
    expect(parseHelperLine('{"type":"result","id":4,"ok":true,"error":null}')).toEqual({ type: 'result', id: 4, ok: true })
  })
  it('ignora JSON roto, tipos desconocidos y result sin id', () => {
    expect(parseHelperLine('{nope')).toBeNull()
    expect(parseHelperLine('{"type":"pcm"}')).toBeNull()
    expect(parseHelperLine('{"type":"result","ok":true}')).toBeNull()
    expect(parseHelperLine('42')).toBeNull()
  })
  it('ignora líneas de más de 512 KiB', () => {
    const big = JSON.stringify({ type: 'sessions', sessions: [], pad: 'x'.repeat(512 * 1024) })
    expect(parseHelperLine(big)).toBeNull()
  })
  it('descarta sesiones de apps desconocidas', () => {
    const line = JSON.stringify({ type: 'sessions', sessions: [{ appId: 'Chrome', title: 'x' }, { appId: 'Spotify', title: 'y' }] })
    const msg = parseHelperLine(line)
    expect(msg?.type === 'sessions' && msg.sessions.map((s) => s.title)).toEqual(['y'])
  })
  it('campos faltantes toman defaults', () => {
    const msg = parseHelperLine('{"type":"sessions","sessions":[{"appId":"Spotify"}]}')
    expect(msg).toEqual({
      type: 'sessions',
      sessions: [{ app: 'spotify', title: '', artist: '', album: '', isPlaying: false, positionMs: 0, durationMs: 0, canSeek: false }]
    })
  })
})

describe('validateAppSend', () => {
  it('acepta app y orden válidas', () => {
    expect(validateAppSend('spotify', 'play')).toEqual({ ok: true, app: 'spotify', cmd: 'play' })
  })
  it('rechaza app u orden no válidas', () => {
    expect(validateAppSend('tidal', 'play').ok).toBe(false)
    expect(validateAppSend('spotify', 'rm -rf').ok).toBe(false)
    expect(validateAppSend('spotify', 'seek').ok).toBe(false)
    expect(validateAppSend(undefined, undefined).ok).toBe(false)
  })
})

describe('validateAppSeek', () => {
  it('acepta posiciones finitas >= 0', () => {
    expect(validateAppSeek('applemusic', 1500)).toEqual({ ok: true, app: 'applemusic', positionMs: 1500 })
    expect(validateAppSeek('spotify', 0).ok).toBe(true)
  })
  it('rechaza NaN, infinito, negativos, strings y por encima de MAX_SAFE_INTEGER', () => {
    for (const bad of [Number.NaN, Infinity, -1, '5', null, undefined, Number.MAX_SAFE_INTEGER + 2]) {
      expect(validateAppSeek('spotify', bad).ok).toBe(false)
    }
    expect(validateAppSeek('nope', 5).ok).toBe(false)
  })
})
