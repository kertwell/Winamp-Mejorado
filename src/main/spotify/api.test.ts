import { describe, expect, it, vi } from 'vitest'
import { MAX_TRACKS, SpotifyApi } from './api'

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

const id22 = (n: number): string => `t${String(n).padStart(21, '0')}`
const PL = '37i9dQZF1DXcBWIGoYBM5M'

const trackItem = (n: number) => ({
  track: { id: id22(n), type: 'track', is_local: false, name: `Tema ${n}`, duration_ms: 1000 + n, artists: [{ name: 'A' }, { name: 'B' }] }
})

function fakeAuth(tokens: (string | null)[] = ['tok1', 'tok2']) {
  let current = tokens[0]
  return {
    getToken: vi.fn(async () => current),
    refresh: vi.fn(async () => {
      current = tokens[1] ?? null
      return current
    })
  }
}

/** Respuestas de páginas de pistas: `total` pistas en páginas de 50 con `next`. */
function pagedTracks(total: number) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input))
    const offset = Number(url.searchParams.get('offset') ?? 0)
    const limit = Number(url.searchParams.get('limit') ?? 50)
    const items = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => trackItem(offset + i))
    const nextOffset = offset + limit
    const next = nextOffset < total ? `https://api.spotify.com/v1${url.pathname.replace('/v1', '')}?offset=${nextOffset}&limit=${limit}` : null
    return json({ items, next, total })
  })
}

describe('SpotifyApi', () => {
  it('playlists: pagina, mapea {id,name,total} y manda el Bearer', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('offset=50'))
        return json({ items: [{ id: 'b'.repeat(22), name: 'Dos', items: { total: 7 } }], next: null })
      return json({ items: [{ id: 'a'.repeat(22), name: 'Uno', tracks: { total: 3 } }, null, { id: 'malo', name: 'x' }], next: 'https://api.spotify.com/v1/me/playlists?offset=50&limit=50' })
    })
    const api = new SpotifyApi({ fetch: fetchMock as unknown as typeof fetch, auth: fakeAuth() })
    expect(await api.playlists()).toEqual([
      { id: 'a'.repeat(22), name: 'Uno', total: 3 },
      { id: 'b'.repeat(22), name: 'Dos', total: 7 }
    ])
    const init = fetchMock.mock.calls[0][1 as never] as unknown as RequestInit
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok1')
  })

  it('tracks: paginación con tope de 500 (deja de pedir al llegar)', async () => {
    const fetchMock = pagedTracks(1200)
    const api = new SpotifyApi({ fetch: fetchMock as unknown as typeof fetch, auth: fakeAuth() })
    const tracks = await api.tracks(PL)
    expect(MAX_TRACKS).toBe(500)
    expect(tracks).toHaveLength(500)
    expect(fetchMock).toHaveBeenCalledTimes(10)
    expect(tracks[0]).toEqual({ id: id22(0), title: 'Tema 0', artist: 'A, B', durationMs: 1000 })
    expect(tracks[499].id).toBe(id22(499))
  })

  it('tracks: omite locales, episodios, nulos e ids inválidos', async () => {
    const fetchMock = vi.fn(async () =>
      json({
        items: [
          trackItem(1),
          { track: null },
          { track: { ...trackItem(2).track, is_local: true } },
          { track: { ...trackItem(3).track, type: 'episode' } },
          { track: { ...trackItem(4).track, id: 'x:y;rm' } },
          { item: trackItem(5).track }
        ],
        next: null
      })
    )
    const api = new SpotifyApi({ fetch: fetchMock as unknown as typeof fetch, auth: fakeAuth() })
    expect((await api.tracks(PL)).map((t) => t.id)).toEqual([id22(1), id22(5)])
  })

  it('tracks: id de playlist inválido → rechaza sin pedir', async () => {
    const fetchMock = vi.fn()
    const api = new SpotifyApi({ fetch: fetchMock as unknown as typeof fetch, auth: fakeAuth() })
    await expect(api.tracks('../me')).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('no sigue un `next` que no sea de api.spotify.com (no filtra el token)', async () => {
    const fetchMock = vi.fn(async () => json({ items: [trackItem(1)], next: 'https://evil.example/v1/x?offset=50' }))
    const api = new SpotifyApi({ fetch: fetchMock as unknown as typeof fetch, auth: fakeAuth() })
    expect(await api.tracks(PL)).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('liked: /me/tracks paginado con el mismo tope', async () => {
    const fetchMock = pagedTracks(600)
    const api = new SpotifyApi({ fetch: fetchMock as unknown as typeof fetch, auth: fakeAuth() })
    const tracks = await api.liked()
    expect(tracks).toHaveLength(500)
    expect(String(fetchMock.mock.calls[0][0])).toContain('/v1/me/tracks')
  })

  it('401 → refresca una vez y reintenta', async () => {
    const auth = fakeAuth()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ error: { status: 401 } }, 401))
      .mockResolvedValueOnce(json({ items: [], next: null }))
    const api = new SpotifyApi({ fetch: fetchMock as unknown as typeof fetch, auth })
    expect(await api.playlists()).toEqual([])
    expect(auth.refresh).toHaveBeenCalledTimes(1)
    expect(((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].headers as Record<string, string>).Authorization).toBe('Bearer tok2')
  })

  it('401 dos veces → error de sesión, sin bucle', async () => {
    const auth = fakeAuth()
    const fetchMock = vi.fn(async () => json({}, 401))
    const api = new SpotifyApi({ fetch: fetchMock as unknown as typeof fetch, auth })
    await expect(api.playlists()).rejects.toThrow(/vuelve a conectar/)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(auth.refresh).toHaveBeenCalledTimes(1)
  })

  it('403 → "Spotify restringió tu app; el control remoto sigue funcionando"', async () => {
    const api = new SpotifyApi({ fetch: (async () => json({}, 403)) as unknown as typeof fetch, auth: fakeAuth() })
    await expect(api.playlists()).rejects.toThrow(new Error('Spotify restringió tu app; el control remoto sigue funcionando'))
  })

  it('429 con Retry-After → error legible, sin reintentar', async () => {
    const fetchMock = vi.fn(async () => json({}, 429, { 'Retry-After': '30' }))
    const api = new SpotifyApi({ fetch: fetchMock as unknown as typeof fetch, auth: fakeAuth() })
    await expect(api.tracks(PL)).rejects.toThrow(/30 s/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('sin sesión → pide conectar, sin red', async () => {
    const fetchMock = vi.fn()
    const api = new SpotifyApi({ fetch: fetchMock as unknown as typeof fetch, auth: fakeAuth([null]) })
    await expect(api.playlists()).rejects.toThrow(/Conecta/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('/items da 404 → prueba /tracks (API antigua)', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) =>
      String(input).includes('/items') ? json({}, 404) : json({ items: [trackItem(1)], next: null })
    )
    const api = new SpotifyApi({ fetch: fetchMock as unknown as typeof fetch, auth: fakeAuth() })
    expect(await api.tracks(PL)).toHaveLength(1)
    expect(String(fetchMock.mock.calls[1][0])).toContain(`/playlists/${PL}/tracks`)
  })

  it('error de red → mensaje legible', async () => {
    const api = new SpotifyApi({
      fetch: (async () => {
        throw new TypeError('fetch failed')
      }) as unknown as typeof fetch,
      auth: fakeAuth()
    })
    await expect(api.playlists()).rejects.toThrow('No se pudo conectar con Spotify')
  })
})
