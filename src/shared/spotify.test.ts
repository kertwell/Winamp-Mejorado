import { describe, expect, it } from 'vitest'
import {
  REDIRECT_URI,
  SPOTIFY_SCOPES,
  buildAuthUrl,
  codeChallenge,
  isClientId,
  isTrackId,
  makeCodeVerifier,
  spotifyIdFromUrl,
  spotifyUrl,
  trackUri
} from './spotify'

const ID = '4uLU6hMCjMI75M1A2tKUQC'

describe('codeChallenge (PKCE S256)', () => {
  it('cumple el vector de RFC 7636 (apéndice B)', () => {
    expect(codeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })
  it('coincide con WebCrypto en longitudes de 0 a 200 (bordes de bloque incluidos)', async () => {
    for (let n = 0; n <= 200; n++) {
      const text = 'aZ9-_.~'.repeat(40).slice(0, n)
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
      const expected = btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
      expect(codeChallenge(text)).toBe(expected)
    }
    expect(codeChallenge('a'.repeat(128))).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })
})

describe('makeCodeVerifier', () => {
  it('43-128 caracteres URL-safe a partir de bytes aleatorios', () => {
    const v = makeCodeVerifier((n) => new Uint8Array(n).map((_, i) => (i * 37 + 11) % 256))
    expect(v.length).toBeGreaterThanOrEqual(43)
    expect(v.length).toBeLessThanOrEqual(128)
    expect(v).toMatch(/^[A-Za-z0-9_-]+$/)
  })
  it('bytes distintos → verificadores distintos', () => {
    const a = makeCodeVerifier((n) => new Uint8Array(n).fill(1))
    const b = makeCodeVerifier((n) => new Uint8Array(n).fill(2))
    expect(a).not.toBe(b)
  })
})

describe('buildAuthUrl', () => {
  const url = buildAuthUrl({ clientId: 'a'.repeat(32), redirectUri: REDIRECT_URI, challenge: 'CH', state: 'ST&x=1' })
  it('va a accounts.spotify.com/authorize con PKCE S256', () => {
    expect(url.startsWith('https://accounts.spotify.com/authorize?')).toBe(true)
    expect(url).toContain('code_challenge_method=S256')
    expect(url).toContain('code_challenge=CH')
    expect(url).toContain('response_type=code')
  })
  it('escapa redirect_uri y state', () => {
    expect(url).toContain('redirect_uri=http%3A%2F%2F127.0.0.1%3A8888%2Fcallback')
    expect(url).not.toContain('redirect_uri=http://')
    expect(new URL(url).searchParams.get('state')).toBe('ST&x=1')
  })
  it('pide solo los scopes de lectura', () => {
    expect(new URL(url).searchParams.get('scope')).toBe('playlist-read-private playlist-read-collaborative user-library-read')
    expect(SPOTIFY_SCOPES).toBe('playlist-read-private playlist-read-collaborative user-library-read')
  })
})

describe('trackUri / ids', () => {
  it('spotify:track:<id> para ids válidos', () => {
    expect(trackUri(ID)).toBe(`spotify:track:${ID}`)
  })
  it('rechaza ids inválidos e inyección', () => {
    for (const bad of ['x:y;rm', '', 'corto', `${ID}x`, `${ID.slice(0, 21)}-`, `${ID.slice(0, 21)} `, 'a'.repeat(22) + '\n']) {
      expect(() => trackUri(bad)).toThrow()
    }
    expect(() => trackUri(42 as unknown as string)).toThrow()
  })
  it('isTrackId', () => {
    expect(isTrackId(ID)).toBe(true)
    expect(isTrackId('x:y;rm')).toBe(false)
    expect(isTrackId(null)).toBe(false)
  })
  it('spotify://<id> ida y vuelta', () => {
    expect(spotifyUrl(ID)).toBe(`spotify://${ID}`)
    expect(spotifyIdFromUrl(`spotify://${ID}`)).toBe(ID)
    expect(spotifyIdFromUrl('spotify://malo')).toBeNull()
    expect(spotifyIdFromUrl(`yt://${ID}`)).toBeNull()
  })
})

describe('isClientId', () => {
  it('32 alfanuméricos', () => {
    expect(isClientId('0123456789abcdefABCDEF0123456789')).toBe(true)
    expect(isClientId('0123456789abcdef')).toBe(false)
    expect(isClientId('0123456789abcdefABCDEF012345678-')).toBe(false)
    expect(isClientId(' 0123456789abcdefABCDEF0123456789')).toBe(false)
    expect(isClientId(undefined)).toBe(false)
  })
})
