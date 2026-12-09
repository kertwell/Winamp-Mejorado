import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SpotifyAuth, type StoredTokens, type TokenStore } from './auth'

const CLIENT = '0123456789abcdefABCDEF0123456789'
const ACCESS = 'ACCESS-TOKEN-secreto-123'
const REFRESH = 'REFRESH-TOKEN-secreto-456'

function memoryStore(initial: StoredTokens | null = null): TokenStore & { data: StoredTokens | null } {
  const s = {
    data: initial,
    load: () => s.data,
    save: (t: StoredTokens) => {
      s.data = t
    },
    clear: () => {
      s.data = null
    }
  }
  return s
}

async function freePort(): Promise<number> {
  const srv = createServer()
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const { port } = srv.address() as AddressInfo
  await new Promise<void>((r) => srv.close(() => r()))
  return port
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const tokenResponse = () => json({ access_token: ACCESS, refresh_token: REFRESH, expires_in: 3600, token_type: 'Bearer' })

/** Arma un SpotifyAuth con un navegador falso que guarda la URL abierta. */
async function setup(opts: { fetch?: typeof fetch; store?: ReturnType<typeof memoryStore>; timeoutMs?: number; now?: () => number } = {}) {
  const port = await freePort()
  let opened = ''
  const fetchMock = vi.fn(opts.fetch ?? (async () => tokenResponse()))
  const store = opts.store ?? memoryStore()
  const auth = new SpotifyAuth({
    fetch: fetchMock as unknown as typeof fetch,
    openExternal: async (url) => {
      opened = url
    },
    store,
    port,
    timeoutMs: opts.timeoutMs ?? 5000,
    now: opts.now ?? (() => 1_000_000),
    randomBytes: (n) => new Uint8Array(n).fill(7)
  })
  const waitOpened = async (): Promise<URL> => {
    for (let i = 0; i < 200 && opened === ''; i++) await new Promise((r) => setTimeout(r, 5))
    return new URL(opened)
  }
  const callback = (query: string) => fetch(`http://127.0.0.1:${port}/callback?${query}`)
  return { auth, store, fetchMock, port, waitOpened, callback }
}

let blocker: Server | undefined
afterEach(async () => {
  vi.restoreAllMocks()
  if (blocker) await new Promise<void>((r) => blocker!.close(() => r()))
  blocker = undefined
})

describe('SpotifyAuth.login', () => {
  it('flujo completo: abre accounts.spotify.com, valida state, canjea el code y guarda tokens', async () => {
    const { auth, store, fetchMock, waitOpened, callback, port } = await setup()
    const done = auth.login(CLIENT)
    const url = await waitOpened()
    expect(url.origin + url.pathname).toBe('https://accounts.spotify.com/authorize')
    expect(url.searchParams.get('redirect_uri')).toBe(`http://127.0.0.1:${port}/callback`)
    const res = await callback(`code=EL-CODE&state=${encodeURIComponent(url.searchParams.get('state')!)}`)
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('cerrar')
    await done
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [endpoint, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(endpoint).toBe('https://accounts.spotify.com/api/token')
    const body = new URLSearchParams(String(init.body))
    expect(body.get('grant_type')).toBe('authorization_code')
    expect(body.get('code')).toBe('EL-CODE')
    expect(body.get('client_id')).toBe(CLIENT)
    expect(body.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43,128}$/)
    expect(store.data).toMatchObject({ clientId: CLIENT, accessToken: ACCESS, refreshToken: REFRESH })
    expect(await auth.getToken()).toBe(ACCESS)
    // El servidor quedó cerrado.
    await expect(callback('code=x&state=y')).rejects.toThrow()
  })

  it('state distinto o ausente → 400, no canjea y sigue esperando el callback bueno', async () => {
    const { auth, store, fetchMock, waitOpened, callback } = await setup()
    let settled = false
    const done = auth.login(CLIENT).finally(() => {
      settled = true
    })
    const url = await waitOpened()
    expect((await callback('code=EL-CODE&state=otro')).status).toBe(400)
    expect((await callback('code=EL-CODE')).status).toBe(400)
    expect((await callback('error=access_denied&state=otro')).status).toBe(400)
    await new Promise((r) => setTimeout(r, 20))
    expect(settled).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    // El callback con el state correcto todavía funciona.
    const res = await callback(`code=BUENO&state=${encodeURIComponent(url.searchParams.get('state')!)}`)
    expect(res.status).toBe(200)
    await done
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(new URLSearchParams(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)).get('code')).toBe('BUENO')
    expect(store.data?.accessToken).toBe(ACCESS)
  })

  it('logout durante un login en curso lo cancela y no guarda tokens (aunque el canje ya haya salido)', async () => {
    let release: (r: Response) => void = () => undefined
    const { auth, store, waitOpened, callback } = await setup({ fetch: () => new Promise<Response>((r) => (release = r)) })
    const done = auth.login(CLIENT)
    const caught = done.catch((e: unknown) => e)
    const url = await waitOpened()
    await callback(`code=c&state=${encodeURIComponent(url.searchParams.get('state')!)}`)
    await new Promise((r) => setTimeout(r, 20)) // el canje está en vuelo
    auth.logout()
    release(tokenResponse())
    expect(((await caught) as Error).message).toMatch(/cancelado/)
    expect(store.data).toBeNull()
  })

  it('abortLogin (cambio de Client ID) cancela la espera y cierra el servidor', async () => {
    const { auth, waitOpened, callback } = await setup()
    const done = auth.login(CLIENT)
    const caught = done.catch((e: unknown) => e)
    await waitOpened()
    await auth.abortLogin()
    expect(((await caught) as Error).message).toMatch(/cancelado/)
    await expect(callback('code=x&state=y')).rejects.toThrow()
  })

  it('error=access_denied → "Cancelaste el acceso"', async () => {
    const { auth, fetchMock, waitOpened, callback } = await setup()
    const done = auth.login(CLIENT)
    const caught = done.catch((e: unknown) => e)
    const url = await waitOpened()
    await callback(`error=access_denied&state=${encodeURIComponent(url.searchParams.get('state')!)}`)
    expect(((await caught) as Error).message).toBe('Cancelaste el acceso')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('callback sin code → "Cancelaste el acceso"', async () => {
    const { auth, waitOpened, callback } = await setup()
    const done = auth.login(CLIENT)
    const caught = done.catch((e: unknown) => e)
    const url = await waitOpened()
    await callback(`state=${encodeURIComponent(url.searchParams.get('state')!)}`)
    expect(((await caught) as Error).message).toBe('Cancelaste el acceso')
  })

  it('puerto ocupado → error claro y no abre el navegador', async () => {
    const port = await freePort()
    blocker = createServer()
    await new Promise<void>((r) => blocker!.listen(port, '127.0.0.1', r))
    const open = vi.fn(async () => undefined)
    const auth = new SpotifyAuth({ fetch: vi.fn() as unknown as typeof fetch, openExternal: open, store: memoryStore(), port })
    await expect(auth.login(CLIENT)).rejects.toThrow(`El puerto ${port} está ocupado`)
    expect(open).not.toHaveBeenCalled()
  })

  it('timeout: rechaza y cierra el servidor', async () => {
    const { auth, waitOpened, callback } = await setup({ timeoutMs: 80 })
    const done = auth.login(CLIENT)
    await waitOpened()
    await expect(done).rejects.toThrow(/tiempo/)
    await expect(callback('code=x&state=y')).rejects.toThrow()
  })

  it('Client ID inválido → rechaza sin abrir nada', async () => {
    const { auth, fetchMock } = await setup()
    await expect(auth.login('corto')).rejects.toThrow(/Client ID/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('el canje falla (400) → error legible sin guardar tokens', async () => {
    const { auth, store, waitOpened, callback } = await setup({ fetch: async () => json({ error: 'invalid_grant' }, 400) })
    const done = auth.login(CLIENT)
    const caught = done.catch((e: unknown) => e)
    const url = await waitOpened()
    await callback(`code=c&state=${encodeURIComponent(url.searchParams.get('state')!)}`)
    expect(((await caught) as Error).message).toMatch(/Spotify/)
    expect(store.data).toBeNull()
  })
})

describe('SpotifyAuth tokens', () => {
  const stored = (expiresAt: number): StoredTokens => ({ clientId: CLIENT, accessToken: 'viejo', refreshToken: REFRESH, expiresAt })

  it('sin tokens → null', async () => {
    const { auth } = await setup()
    expect(await auth.getToken()).toBeNull()
    expect(auth.connected).toBe(false)
  })

  it('token vigente → se usa sin red', async () => {
    const { auth, fetchMock } = await setup({ store: memoryStore(stored(1_000_000 + 3_600_000)) })
    expect(await auth.getToken()).toBe('viejo')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('token vencido → refresca con refresh_token y guarda el nuevo', async () => {
    const store = memoryStore(stored(1_000_000 - 1))
    const { auth, fetchMock } = await setup({ store, fetch: async () => json({ access_token: 'nuevo', expires_in: 3600 }) })
    expect(await auth.getToken()).toBe('nuevo')
    const body = new URLSearchParams(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(body.get('grant_type')).toBe('refresh_token')
    expect(body.get('refresh_token')).toBe(REFRESH)
    expect(body.get('client_id')).toBe(CLIENT)
    // Spotify puede no devolver refresh_token nuevo: se conserva el anterior.
    expect(store.data).toMatchObject({ accessToken: 'nuevo', refreshToken: REFRESH, expiresAt: 1_000_000 + 3_600_000 })
  })

  it('dos getToken a la vez refrescan una sola vez', async () => {
    const { auth, fetchMock } = await setup({ store: memoryStore(stored(0)), fetch: async () => json({ access_token: 'nuevo', expires_in: 3600 }) })
    const [a, b] = await Promise.all([auth.getToken(), auth.getToken()])
    expect([a, b]).toEqual(['nuevo', 'nuevo'])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('refresh_token revocado (400) → borra tokens y devuelve null', async () => {
    const store = memoryStore(stored(0))
    const { auth } = await setup({ store, fetch: async () => json({ error: 'invalid_grant' }, 400) })
    expect(await auth.getToken()).toBeNull()
    expect(store.data).toBeNull()
  })

  it('tokens de otro Client ID no se usan', async () => {
    const { auth } = await setup({ store: memoryStore({ ...stored(9e15), clientId: 'b'.repeat(32) }) })
    expect(await auth.getToken(CLIENT)).toBeNull()
  })

  it('logout borra los tokens', async () => {
    const store = memoryStore(stored(9e15))
    const { auth } = await setup({ store })
    auth.logout()
    expect(store.data).toBeNull()
    expect(await auth.getToken()).toBeNull()
  })

  it('los tokens nunca aparecen en la consola', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined))
    // Login completo + refresco fallido + refresco correcto.
    const { auth, waitOpened, callback } = await setup()
    const done = auth.login(CLIENT)
    const url = await waitOpened()
    await callback(`code=c&state=${encodeURIComponent(url.searchParams.get('state')!)}`)
    await done
    const bad = await setup({ store: memoryStore(stored(0)), fetch: async () => json({ error: 'invalid_grant', access_token: ACCESS }, 400) })
    await bad.auth.getToken()
    const net = await setup({
      store: memoryStore(stored(0)),
      fetch: async () => {
        throw new Error(`fallo de red ${REFRESH}`)
      }
    })
    await net.auth.getToken().catch(() => undefined)
    const logged = spies.flatMap((s) => s.mock.calls.map((c) => c.map((x) => (x instanceof Error ? x.message + x.stack : String(x))).join(' ')))
    for (const line of logged) {
      expect(line).not.toContain(ACCESS)
      expect(line).not.toContain(REFRESH)
    }
  })
})
