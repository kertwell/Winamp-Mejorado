import { randomBytes as nodeRandomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { SPOTIFY_PORT, buildAuthUrl, codeChallenge, isClientId, makeCodeVerifier } from '@shared/spotify'

/** Tokens guardados (cifrados en disco por el `TokenStore` de producción). */
export interface StoredTokens {
  clientId: string
  accessToken: string
  refreshToken: string
  /** Epoch ms en que vence el access token. */
  expiresAt: number
}

export interface TokenStore {
  load(): StoredTokens | null
  save(tokens: StoredTokens): void
  clear(): void
}

export interface SpotifyAuthDeps {
  fetch: typeof fetch
  /** Abre el navegador del sistema (en la app: `shell.openExternal`). */
  openExternal: (url: string) => Promise<void>
  store: TokenStore
  now?: () => number
  randomBytes?: (n: number) => Uint8Array
  /** Puerto del loopback (8888 en la app; los tests usan uno libre). */
  port?: number
  /** Tiempo máximo para completar el login en el navegador (3 min). */
  timeoutMs?: number
}

const TOKEN_URL = 'https://accounts.spotify.com/api/token'
const LOGIN_TIMEOUT_MS = 3 * 60_000
/** Margen antes del vencimiento para refrescar por adelantado. */
const EXPIRY_MARGIN_MS = 60_000

const CANCELLED = 'Inicio de sesión de Spotify cancelado'
/** Tras pedir el cierre del servidor, las conexiones que sigan abiertas se cortan a la fuerza. */
const FORCE_CLOSE_MS = 2000

const PAGE = (text: string): string =>
  `<!doctype html><html lang="es"><meta charset="utf-8"><title>Winap-Mejorado</title><body style="font:16px 'Segoe UI',sans-serif;background:#11131a;color:#cfe;padding:2em"><p>${text}</p></body></html>`
const PAGE_OK = PAGE('Listo: ya puedes cerrar esta pestaña y volver a Winap-Mejorado.')
const PAGE_CANCEL = PAGE('No se conectó Spotify. Puedes cerrar esta pestaña y volver a Winap-Mejorado.')
const PAGE_BAD = PAGE('Respuesta no válida. Cierra esta pestaña y vuelve a intentar desde Winap-Mejorado.')

/** Cuerpo de token de Spotify validado; nunca se registra en consola. */
interface TokenBody {
  access_token: string
  refresh_token?: string
  expires_in: number
}

function parseTokenBody(value: unknown): TokenBody | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (typeof v.access_token !== 'string' || v.access_token === '') return null
  const expires = typeof v.expires_in === 'number' && Number.isFinite(v.expires_in) && v.expires_in > 0 ? v.expires_in : 3600
  return {
    access_token: v.access_token,
    refresh_token: typeof v.refresh_token === 'string' && v.refresh_token !== '' ? v.refresh_token : undefined,
    expires_in: expires
  }
}

/** Error de token: `revoked` si Spotify rechazó el refresh_token (hay que volver a conectar). */
class TokenError extends Error {
  constructor(
    message: string,
    readonly revoked: boolean
  ) {
    super(message)
  }
}

/**
 * Login PKCE de Spotify con el Client ID del usuario. Servidor HTTP temporal solo en 127.0.0.1
 * (puerto fijo 8888) que valida `state`, responde una página de cierre y se cierra siempre (éxito,
 * error, cancelación o 3 min). Los tokens se guardan en el `TokenStore` y nunca se registran.
 */
export class SpotifyAuth {
  private readonly now: () => number
  private readonly randomBytes: (n: number) => Uint8Array
  private readonly port: number
  private readonly timeoutMs: number
  private refreshing: Promise<string | null> | null = null
  /** Cancela la espera del login en curso (si hay uno). */
  private cancelLogin: (() => Promise<void>) | null = null
  /** Cambia con cada login nuevo / cancelación: un login viejo no guarda tokens. */
  private generation = 0

  constructor(private readonly deps: SpotifyAuthDeps) {
    this.now = deps.now ?? Date.now
    this.randomBytes = deps.randomBytes ?? ((n) => new Uint8Array(nodeRandomBytes(n)))
    this.port = deps.port ?? SPOTIFY_PORT
    this.timeoutMs = deps.timeoutMs ?? LOGIN_TIMEOUT_MS
  }

  get redirectUri(): string {
    return `http://127.0.0.1:${this.port}/callback`
  }

  /** Hay tokens guardados (de cualquier Client ID; `getToken(clientId)` filtra). */
  get connected(): boolean {
    return this.deps.store.load() !== null
  }

  /** Hay tokens guardados de este Client ID (sin red: no comprueba que sigan vigentes). */
  connectedFor(clientId: string): boolean {
    return this.deps.store.load()?.clientId === clientId
  }

  /** Abre el navegador y espera el callback. Un login nuevo cancela el anterior. */
  async login(clientId: string): Promise<void> {
    if (!isClientId(clientId)) throw new Error('El Client ID de Spotify no es válido (32 letras y números)')
    await this.abortLogin() // un login nuevo reemplaza al anterior
    const generation = this.generation
    const cancelled = (): boolean => generation !== this.generation
    const verifier = makeCodeVerifier(this.randomBytes)
    const state = makeCodeVerifier(this.randomBytes)
    const code = await this.waitForCode(clientId, verifier, state)
    if (cancelled()) throw new Error(CANCELLED)
    const body = await this.tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri,
      client_id: clientId,
      code_verifier: verifier
    })
    // Logout o cambio de Client ID mientras se canjeaba: no se guardan tokens.
    if (cancelled()) throw new Error(CANCELLED)
    if (!body.refresh_token) throw new Error('Spotify no devolvió una sesión válida')
    this.deps.store.save({
      clientId,
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
      expiresAt: this.now() + body.expires_in * 1000
    })
  }

  /**
   * Cancela el login en curso (si hay): cierra su servidor y, si ya iba por el canje, impide que
   * guarde tokens. Lo usan logout, el cambio de Client ID y el cierre de la app.
   */
  abortLogin(): Promise<void> {
    this.generation++
    return this.cancelLogin ? this.cancelLogin() : Promise.resolve()
  }

  /** Cierra el servidor de un login en curso (al salir de la app). */
  dispose(): Promise<void> {
    return this.abortLogin()
  }

  logout(): void {
    void this.abortLogin()
    this.refreshing = null
    this.deps.store.clear()
  }

  /**
   * Access token vigente (refresca si vence en menos de 1 min). `null` si no hay sesión, si es de
   * otro Client ID o si Spotify revocó el refresh_token (se borran los tokens).
   */
  async getToken(clientId?: string): Promise<string | null> {
    const tokens = this.deps.store.load()
    if (!tokens || (clientId !== undefined && tokens.clientId !== clientId)) return null
    if (tokens.expiresAt - EXPIRY_MARGIN_MS > this.now()) return tokens.accessToken
    return this.refresh()
  }

  /** Refresca ya (p. ej. tras un 401). Las llamadas simultáneas comparten un solo refresco. */
  refresh(): Promise<string | null> {
    this.refreshing ??= this.doRefresh().finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  private async doRefresh(): Promise<string | null> {
    const tokens = this.deps.store.load()
    if (!tokens) return null
    let body: TokenBody
    try {
      body = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken, client_id: tokens.clientId })
    } catch (error) {
      if (error instanceof TokenError && error.revoked) {
        this.deps.store.clear()
        return null
      }
      throw error
    }
    // Si el usuario cerró sesión mientras se refrescaba, no se resucitan los tokens.
    if (this.deps.store.load() === null) return null
    this.deps.store.save({
      clientId: tokens.clientId,
      accessToken: body.access_token,
      refreshToken: body.refresh_token ?? tokens.refreshToken,
      expiresAt: this.now() + body.expires_in * 1000
    })
    return body.access_token
  }

  /** POST al endpoint de tokens. Los errores no incluyen el cuerpo (podría traer tokens). */
  private async tokenRequest(params: Record<string, string>): Promise<TokenBody> {
    let res: Response
    try {
      res = await this.deps.fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params).toString(),
        signal: AbortSignal.timeout(20_000)
      })
    } catch {
      throw new TokenError('No se pudo conectar con Spotify', false)
    }
    if (!res.ok) {
      // 400 = invalid_grant / invalid_client: el código o el refresh_token ya no sirven.
      throw new TokenError(`Spotify rechazó el inicio de sesión (${res.status}); vuelve a conectar`, res.status === 400 || res.status === 401)
    }
    const body = parseTokenBody(await res.json().catch(() => null))
    if (!body) throw new TokenError('Spotify devolvió una respuesta no válida', false)
    return body
  }

  /** Levanta el servidor de loopback, abre el navegador y resuelve con el `code`. */
  private waitForCode(clientId: string, verifier: string, state: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const server = createServer()
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      // Cierre ordenado: deja terminar de enviar la página de cierre (respuestas con
      // `Connection: close`), corta las conexiones ociosas y, si algo queda colgado, fuerza.
      const closeServer = (): Promise<void> =>
        new Promise((done) => {
          if (!server.listening) return done()
          const force = setTimeout(() => server.closeAllConnections(), FORCE_CLOSE_MS)
          force.unref()
          server.close(() => {
            clearTimeout(force)
            done()
          })
          server.closeIdleConnections()
        })
      const finish = (error: Error | null, code?: string): Promise<void> => {
        if (settled) return Promise.resolve()
        settled = true
        clearTimeout(timer)
        if (this.cancelLogin === cancel) this.cancelLogin = null
        const closed = closeServer()
        if (error) reject(error)
        else resolve(code!)
        return closed
      }
      const cancel = (): Promise<void> => finish(new Error(CANCELLED))
      this.cancelLogin = cancel

      server.on('request', (req: IncomingMessage, res: ServerResponse) => {
        const reply = (status: number, html: string): void => {
          res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' })
          res.end(html)
        }
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        if (req.method !== 'GET' || url.pathname !== '/callback') return reply(404, PAGE_BAD)
        // `state` ausente o distinto: no viene de nuestro pedido (otra pestaña, un sitio que pega
        // al loopback, un login anterior). Se responde 400 y se sigue esperando el bueno: solo un
        // callback con el `state` correcto termina el login.
        if (url.searchParams.get('state') !== state) return reply(400, PAGE_BAD)
        const code = url.searchParams.get('code')
        const error = url.searchParams.get('error')
        if (error !== null || !code) {
          reply(200, PAGE_CANCEL)
          void finish(new Error(error === null || error === 'access_denied' ? 'Cancelaste el acceso' : 'Spotify rechazó el acceso'))
          return
        }
        reply(200, PAGE_OK)
        void finish(null, code)
      })
      server.on('error', (error: NodeJS.ErrnoException) => {
        void finish(
          error.code === 'EADDRINUSE'
            ? new Error(`El puerto ${this.port} está ocupado por otro programa; ciérralo y vuelve a intentar`)
            : new Error(`No se pudo esperar la respuesta de Spotify (${error.code ?? 'error'})`)
        )
      })
      server.listen(this.port, '127.0.0.1', () => {
        if (settled) return
        timer = setTimeout(() => void finish(new Error('Se agotó el tiempo para conectar Spotify (3 min); vuelve a intentar')), this.timeoutMs)
        const url = buildAuthUrl({ clientId, redirectUri: this.redirectUri, challenge: codeChallenge(verifier), state })
        this.deps.openExternal(url).catch(() => void finish(new Error('No se pudo abrir el navegador')))
      })
    })
  }
}
