import { BrowserWindow, screen, session as sessions, type Session, type WebContents } from 'electron'
import { DEFAULT_VIDEO_TITLE, videoWindowTitle } from '@shared/videoTitle'
import type { Rect } from '@shared/layout'
import type { VideoWindowSettings, YtPlayerState } from '@shared/types'
import { videoIdFromYtUrl, ytUrl } from '@shared/youtube'
import { buildEqScript, eqApplyDone, type EqSettings } from '@shared/equalizer'
import { adBlockEnabled, AD_SKIP_INTERVAL_MS, buildAdRestoreScript, buildAdSkipScript, isAdRequest } from './adblock'
import {
  fitToWorkAreas,
  NO_VIDEO_CSS,
  sanitizeVideoWindow,
  showsNoVideoLabel,
  VIDEO_CSS,
  VIDEO_DEFAULT_SIZE,
  VIDEO_MIN_SIZE
} from './videoMode'

/**
 * Reproductor oculto de YouTube Music (portado de winamp-tidal `ytmusic/player.ts`).
 *
 * music.youtube.com vive en una ventana oculta (sesión persistente `persist:ytmusic`, con la
 * cuenta del usuario si inició sesión) y hace la reproducción real; el proceso principal la
 * maneja llamando a los métodos de su reproductor HTML5 (`#movie_player`) con
 * `executeJavaScript` (mundo principal de la página, donde viven esos métodos).
 *
 * Detección de errores (video privado, eliminado, inexistente, con restricción de edad, no
 * disponible en la región o que YouTube Music no deja reproducir). Comprobado con Electron 44
 * contra music.youtube.com (dic. 2026): con un video no reproducible el reproductor queda en
 * `-1` (unstarted) para siempre y a la vez:
 *   1. `getPlayerResponse().playabilityStatus.status` es distinto de `'OK'` (`ERROR`,
 *      `UNPLAYABLE`, `LOGIN_REQUIRED`, `AGE_CHECK_REQUIRED`…) con `reason` legible (en el idioma
 *      de la página: se carga con `hl=es`). Con un id inexistente no hay `videoDetails`.
 *   2. El reproductor dispara su evento `onError` (códigos 2, 5, 100, 101, 150).
 *   3. Se muestra el aviso `.ytp-error` dentro de `#movie_player`.
 * Se considera error (ver `toPlayerState`): (1) si la respuesta es del mismo video que reporta
 * el reproductor —o, sin `videoDetails`, si además hubo (2) o (3), para no confundir la
 * respuesta vieja del video anterior—; si no, (2) desde la última carga; si no, (3).
 *
 * Anuncios: sin sesión puede haber un anuncio antes del tema; mientras dura, `#movie_player`
 * tiene la clase `ad-showing` (→ `ad: true`) y el estado sigue en `unstarted`.
 *
 * ¿El tema tiene video? (`hasVideo`, ver `hasVideoOf`): `getPlayerResponse().videoDetails` trae
 * `musicVideoType`. Comprobado contra music.youtube.com (dic. 2026): un video musical
 * (`dQw4w9WgXcQ`) es `MUSIC_VIDEO_TYPE_OMV` y se ve la imagen; una pista de "canción" del
 * catálogo (`4D7u5KF7SP8`, "Get Lucky", resultado `song` de la búsqueda) es
 * `MUSIC_VIDEO_TYPE_ATV`: YouTube Music oculta `#song-video` y no hay imagen (solo audio). Se
 * considera que hay video si la respuesta es del mismo video que reporta el reproductor y no es
 * ATV (un tipo ausente o desconocido, p. ej. un video normal de YouTube, cuenta como video). Es una
 * propiedad del tema: durante un anuncio no cambia.
 */

const HOME = 'https://music.youtube.com/?hl=es'
const LOGIN =
  'https://accounts.google.com/ServiceLogin?service=youtube&continue=' + encodeURIComponent('https://music.youtube.com/')
const PARTITION = 'persist:ytmusic'
const READY_TIMEOUT_MS = 20_000
const POLL_MS = 500
/** Tope de cada muestreo: un `executeJavaScript` colgado (recarga, página trabada) no frena el sondeo. */
const STATUS_TIMEOUT_MS = 2000

type PlayerStateName = YtPlayerState['state']

/** Estados del reproductor de YouTube → `YtPlayerState['state']` (desconocido = `unstarted`). */
export function mapState(n: number): PlayerStateName {
  switch (n) {
    case 0:
      return 'ended'
    case 1:
      return 'playing'
    case 2:
      return 'paused'
    case 3:
      return 'buffering'
    case 5:
      return 'cued'
    default:
      return 'unstarted'
  }
}

/** ¿Es un videoId válido (11 caracteres `[\w-]`, la misma regla que `videoIdFromYtUrl`)? */
export function isVideoId(value: unknown): value is string {
  return typeof value === 'string' && videoIdFromYtUrl(ytUrl(value)) === value
}

/** Hosts a los que puede navegar la ventana de YouTube (marco principal): YouTube y Google. */
export function isYtAllowedUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  const host = parsed.hostname.toLowerCase()
  // accounts.youtube.com queda incluido en *.youtube.com.
  return isUnder(host, 'youtube.com') || GOOGLE_HOST.test(host)
}

/** `host` es `domain` o un subdominio suyo (sin parecidos como `notdomain` o `domain.evil.com`). */
function isUnder(host: string, domain: string): boolean {
  return host === domain || host.endsWith('.' + domain)
}

/**
 * Google y sus dominios de país, que el inicio de sesión puede usar en redirecciones
 * (p. ej. `accounts.google.com.ar/accounts/SetSID`): `google.com`, `google.<tld de 2 letras>`,
 * `google.com.<cc>` y `google.co.<cc>`, con o sin subdominios. No acepta `evilgoogle.com` ni
 * `google.com.evil.com`.
 */
const GOOGLE_HOST = /^(?:[a-z0-9-]+\.)*google\.(?:com|[a-z]{2}|com\.[a-z]{2}|co\.[a-z]{2})$/

/** Lo que devuelve `STATUS_SCRIPT` desde la página. */
export interface RawStatus {
  videoId: string
  state: number
  positionMs: number
  durationMs: number
  ad: boolean
  /** `getPlayerResponse().playabilityStatus` (+ `videoDetails.videoId` si lo hay). */
  playability: { status?: string; reason?: string; videoId?: string } | null
  /** Último código de `onError` desde la última carga, o `null`. */
  errorCode: number | null
  /** Texto del aviso `.ytp-error` si está visible, o `''`. */
  overlay: string
  /** `getPlayerResponse().videoDetails` (`videoId` y `musicVideoType`, `''` si falta), o `null`. */
  details: { videoId: string; musicVideoType: string } | null
}

/** `musicVideoType` de las pistas solo-audio de YouTube Music ("Art Track"). */
const AUDIO_ONLY_TYPE = 'MUSIC_VIDEO_TYPE_ATV'

/** ¿El tema que suena tiene video real? (ver cabecera). */
export function hasVideoOf(raw: RawStatus): boolean {
  const d = raw.details
  return d != null && raw.videoId !== '' && d.videoId === raw.videoId && d.musicVideoType !== AUDIO_ONLY_TYPE
}

const AGE_STATUSES = new Set(['AGE_CHECK_REQUIRED', 'AGE_VERIFICATION_REQUIRED', 'CONTENT_CHECK_REQUIRED'])

/** Mensaje legible en castellano para un error del reproductor. */
export function errorMessage(info: { status?: string; reason?: string; code?: number | null }): string {
  const { status, reason, code } = info
  if (status === 'LOGIN_REQUIRED') return 'Hay que iniciar sesión para verlo (video privado o con restricción de edad).'
  if (status && AGE_STATUSES.has(status)) return 'Video con restricción de edad: no se puede reproducir aquí.'
  if (reason) return reason
  if (status === 'UNPLAYABLE') return 'No se puede reproducir en YouTube Music (región, derechos o no disponible).'
  switch (code) {
    case 2:
      return 'Identificador de video no válido.'
    case 5:
      return 'Error del reproductor de YouTube.'
    case 100:
      return 'El video no existe, es privado o fue eliminado.'
    case 101:
    case 150:
      return 'El propietario no permite reproducirlo fuera de YouTube.'
    default:
      return 'El video no está disponible.'
  }
}

const ms = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.round(n) : 0)

/** Convierte el muestreo crudo de la página al estado que ve el renderer (ver cabecera). */
export function toPlayerState(raw: RawStatus): YtPlayerState {
  const state: YtPlayerState = {
    videoId: raw.videoId,
    state: mapState(raw.state),
    positionMs: ms(raw.positionMs),
    durationMs: ms(raw.durationMs),
    ad: raw.ad,
    hasVideo: hasVideoOf(raw)
  }
  const failed = { ...state, state: 'error' as const, hasVideo: false }
  const p = raw.playability
  const bad = p != null && !!p.status && p.status !== 'OK'
  const sameVideo = p?.videoId ? p.videoId === raw.videoId : raw.errorCode != null || raw.overlay !== ''
  if (bad && sameVideo) {
    return { ...failed, error: errorMessage({ status: p.status, reason: p.reason, code: raw.errorCode }) }
  }
  if (raw.errorCode != null) return { ...failed, error: errorMessage({ code: raw.errorCode }) }
  if (raw.overlay) return { ...failed, error: raw.overlay }
  return state
}

/** Se ejecuta en la página (mundo principal). Devuelve `RawStatus` o `null` si aún no hay player. */
const STATUS_SCRIPT = `(() => {
  const p = document.querySelector('#movie_player')
  if (!p || typeof p.getPlayerState !== 'function') return null
  const d = p.getVideoData ? p.getVideoData() || {} : {}
  let playability = null
  let details = null
  try {
    const r = p.getPlayerResponse ? p.getPlayerResponse() : null
    const vd = r && r.videoDetails
    if (vd) details = { videoId: String(vd.videoId || ''), musicVideoType: String(vd.musicVideoType || '') }
    const ps = r && r.playabilityStatus
    if (ps) {
      let reason = typeof ps.reason === 'string' ? ps.reason : ''
      if (!reason) {
        const runs = ps.errorScreen && ps.errorScreen.playerErrorMessageRenderer &&
          ps.errorScreen.playerErrorMessageRenderer.reason && ps.errorScreen.playerErrorMessageRenderer.reason.runs
        if (Array.isArray(runs)) reason = runs.map((x) => x.text || '').join('')
      }
      playability = {
        status: String(ps.status || ''),
        reason: reason.slice(0, 200),
        videoId: (r.videoDetails && r.videoDetails.videoId) || ''
      }
    }
  } catch (e) {}
  const ov = p.querySelector('.ytp-error')
  let overlay = ''
  if (ov && getComputedStyle(ov).display !== 'none') {
    const why = ov.querySelector('.ytp-error-content-wrap-reason')
    overlay = ((why || ov).textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 200)
  }
  const code = window.__winapYtError
  return {
    videoId: d.video_id || '',
    state: p.getPlayerState(),
    positionMs: Math.round((p.getCurrentTime() || 0) * 1000),
    durationMs: Math.round((p.getDuration() || 0) * 1000),
    ad: p.classList.contains('ad-showing'),
    playability,
    errorCode: typeof code === 'number' ? code : null,
    overlay,
    details
  }
})()`

/**
 * Se ejecuta en la página: ¿`#movie_player` ocupa toda la ventana? (`null` si aún no existe).
 * Sirve para comprobar, al mostrar la ventana de video, que el CSS sigue aplicado.
 */
const COVERS_SCRIPT = `(() => {
  const p = document.querySelector('#movie_player')
  if (!p) return null
  const r = p.getBoundingClientRect()
  return Math.abs(r.left) < 1 && Math.abs(r.top) < 1 && Math.abs(r.width - innerWidth) < 1 && Math.abs(r.height - innerHeight) < 1
})()`

/** Título fijo de la ventana de video (la página no lo cambia). */
const VIDEO_TITLE = DEFAULT_VIDEO_TITLE

/** Espera tras un clic simple antes de alternar play/pausa: un segundo clic lo convierte en doble clic (pantalla completa). */
const VIDEO_CLICK_DELAY_MS = 260
/** Espera antes de guardar posición/tamaño tras mover o redimensionar (no se escribe por pixel). */
const SAVE_DEBOUNCE_MS = 500

/** Persistencia de `Settings.videoWindow` (la da `index.ts`; sin ella no se guarda nada). */
export interface YtPlayerOptions {
  loadVideoWindow?: () => unknown
  saveVideoWindow?: (value: VideoWindowSettings) => void
  /** Bounds (DIP) de la ventana principal: la ventana de video se abre por primera vez en ese monitor. */
  preferredBounds?: () => Rect | undefined
  /** `Settings.blockAds` (por defecto activo): cancela peticiones publicitarias de la sesión. */
  blockAds?: () => unknown
}

/** User-agent de Chrome normal, sin el token "Electron/…". */
const chromeUserAgent = (): string =>
  `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`

/**
 * Google no deja iniciar sesión desde Chromium embebido ("Este navegador o aplicación puede no
 * ser seguro"), ni siquiera con user-agent de Chrome, pero sí con el de Firefox. Solo durante el
 * login la ventana se presenta como Firefox y quita los client hints de Chromium.
 */
const FIREFOX_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0'
const GOOGLE_URLS = ['https://accounts.google.com/*', 'https://*.google.com/*', 'https://accounts.youtube.com/*']

/** Nombre de cookie válido (token de RFC 6265: sin espacios, `;`, `,`, `=` ni caracteres de control). */
const COOKIE_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
/** Valor de cookie válido (cookie-octet de RFC 6265, opcionalmente entre comillas dobles). */
const COOKIE_VALUE = /^(?:[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]*|"[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]*")$/

/** ¿El dominio de una cookie es youtube.com o un subdominio (con o sin punto inicial)? */
const isYouTubeCookieDomain = (domain: string): boolean =>
  isUnder(domain.trim().toLowerCase().replace(/^\./, ''), 'youtube.com')

/**
 * Cookies de youtube.com desde un encabezado "cookie:", un cookies.txt Netscape o un export JSON.
 * En los tres formatos se descartan las cookies de otros dominios y las de nombre o valor no
 * válidos (así `cookies.set` no falla a mitad de una importación).
 */
export function parseCookies(text: string): { name: string; value: string }[] {
  const valid = (c: { name: string; value: string }): boolean => COOKIE_NAME.test(c.name) && COOKIE_VALUE.test(c.value)
  const input = text.trim()
  if (input.startsWith('[')) {
    try {
      const list: unknown = JSON.parse(input)
      if (!Array.isArray(list)) return []
      const result: { name: string; value: string }[] = []
      for (const item of list as unknown[]) {
        if (item == null || typeof item !== 'object') continue
        const { name, value, domain } = item as { name?: unknown; value?: unknown; domain?: unknown }
        if (typeof name !== 'string' || (typeof value !== 'string' && typeof value !== 'number')) continue
        if (typeof domain === 'string' && domain && !isYouTubeCookieDomain(domain)) continue
        result.push({ name, value: String(value) })
      }
      return result.filter(valid)
    } catch {
      return []
    }
  }
  if (/\t/.test(input)) {
    return input
      .split(/\r?\n/)
      .map((line) => line.replace(/^#HttpOnly_/, '').split('\t'))
      .filter((f) => f.length >= 7 && isYouTubeCookieDomain(f[0]))
      .map((f) => ({ name: f[5], value: f[6].trim() }))
      .filter(valid)
  }
  return input
    .replace(/^cookie:\s*/i, '')
    .split(/;\s*/)
    .map((pair) => {
      const at = pair.indexOf('=')
      return at > 0 ? { name: pair.slice(0, at).trim(), value: pair.slice(at + 1).trim() } : undefined
    })
    .filter((c): c is { name: string; value: string } => c != null && valid(c))
}

/** Errores de red de Chromium (`ERR_…`) que significan "sin conexión" o "no se llega al sitio". */
const NETWORK_ERROR =
  /ERR_(INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|CONNECTION_\w+|NETWORK_\w+|TIMED_OUT|ADDRESS_UNREACHABLE|PROXY_\w+|TUNNEL_CONNECTION_FAILED|SSL_\w+|CERT_\w+|EMPTY_RESPONSE)/

/** Mensaje en castellano para un fallo al cargar music.youtube.com (nunca el texto crudo de Chromium). */
export function loadErrorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  if (NETWORK_ERROR.test(text)) return 'Sin conexión con YouTube Music. Revisa tu conexión a internet.'
  return 'YouTube Music no cargó. Revisa la conexión a internet.'
}

/**
 * Ventanas:
 * - **Reproductor** (`window`): oculta por defecto; nunca navega fuera de music.youtube.com por el
 *   login. Es también la **ventana de video** (modo video, ver abajo).
 * - **Login** (`loginWindow`): ventana propia, solo mientras dura `login()`, en la misma sesión
 *   `persist:ytmusic`. Solo ella usa el user-agent de Firefox. Cerrarla la destruye (= cancelar).
 *   Como el login nunca toca la ventana del reproductor, login y modo video no se pisan:
 *   `showVideo()` funciona aunque haya un login abierto (son dos ventanas distintas).
 *
 * Modo video (`showVideo`/`hideVideo`): la misma ventana del reproductor, que siempre lleva
 * `VIDEO_CSS` (inyectado en cada `dom-ready`; mientras está oculta no se ve, y así nunca se muestra
 * la interfaz de YouTube Music). Es una ventana normal: marco del sistema, redimensionable, fondo
 * negro, título fijo, sin menú. Mostrar u ocultar no recarga la página: el audio no se corta
 * (`backgroundThrottling: false`).
 * - La página no recibe ratón ni teclado (`before-mouse-event`/`before-input-event` con
 *   `preventDefault`): un clic no pausa ni abre nada de YouTube y sus atajos (espacio, k, j, l…)
 *   no funcionan; el control es el de Winamp. El doble clic izquierdo y `F11` alternan pantalla
 *   completa, y `Esc` la quita: se detectan en el proceso principal, sin ningún script en la
 *   página. Las teclas con Alt pasan (Alt+F4 y atajos del sistema).
 * - `showVideo()` muestra sin activar (`showInactive`): el foco del teclado se queda en Winamp.
 * - La X oculta (no destruye) y avisa `onVideoVisible(false)`; la música sigue.
 * - Posición/tamaño: al crear la ventana y en cada `showVideo()` se ajustan con `fitToWorkAreas`
 *   (DIP) a las áreas útiles de `screen.getAllDisplays()` (monitor desconectado ⇒ vuelve a uno
 *   conectado; sin posición guardada, el monitor de la ventana principal), con un solo `setBounds`
 *   y solo si cambió. `hideVideo()` sale de pantalla completa antes de ocultar y `showVideo()` la
 *   vuelve a poner después de ajustar, en el monitor donde quedó la ventana.
 * - Aviso "Este tema no tiene video": CSS aparte que se pone/quita desde el sondeo según `hasVideo`. Se guardan (`getNormalBounds()` +
 *   pantalla completa) con debounce de 500 ms tras mover/redimensionar o entrar/salir de pantalla
 *   completa, al ocultar y al cerrar (`dispose`); solo si la ventana se mostró en esta sesión.
 *
 * Cambio de sesión (login, importar cookies, logout): la página del reproductor necesita recargarse
 * para usar la nueva sesión, pero recargarla corta el audio. Regla (`afterSessionChange`):
 * - si no hay reproductor abierto, nada (la próxima carga ya usa la sesión nueva);
 * - si está sonando (playing, buffering o anuncio), la recarga se aplaza (`pendingReload`) hasta la
 *   próxima `load()` (siguiente tema) o `play()` (reanudar tras pausa);
 * - si no está sonando (pausa, stop, fin, error), se recarga ya.
 * `play()` se repara sola: si la página no tiene el video actual (recargada, caída) o hay una
 * recarga pendiente, vuelve a cargar el video en la última posición conocida en vez de llamar a
 * `playVideo()` sobre una página vacía (eso dejaba a Webamp en PLAYING sin sonido).
 *
 * Si la página del reproductor se cae (`render-process-gone`) o falla su carga (`did-fail-load`),
 * se empuja un estado `error` del video actual: el renderer lo trata como un fallo (se detiene o
 * salta) y un Play posterior lo vuelve a cargar.
 */
export class YtPlayerWindow {
  readonly session: Session = sessions.fromPartition(PARTITION)
  private window: BrowserWindow | undefined
  private ready: Promise<void> | undefined
  /** La página del reproductor terminó de cargar (con `#movie_player`). */
  private loaded = false
  /** Cuenta las cargas de la página (una carga vieja no marca `loaded`). */
  private generation = 0
  /** Ventana de inicio de sesión abierta (solo durante `login()`). */
  private loginWindow: BrowserWindow | undefined
  /** Volumen 0..100 pedido por el renderer; se aplica también en cada carga. */
  private volume = 100
  /** Último video cargado y su última posición conocida (para reanudar tras una recarga). */
  private current = ''
  private resumeMs = 0
  /** La sesión cambió con un tema sonando: recargar la página en la próxima `load()`/`play()`. */
  private pendingReload = false
  private readonly watchers = new Set<(s: YtPlayerState) => void>()
  private timer: NodeJS.Timeout | undefined
  private polling = false
  /** Último estado enviado (JSON), para no repetir muestras idénticas. */
  private lastSent = ''
  /** Tras `dispose()` no se vuelve a crear la ventana ni se reintenta la carga. */
  private disposed = false
  /** Inicio de sesión en curso (dos llamadas a la vez comparten el mismo). */
  private signIn: Promise<void> | undefined
  /** La ventana de video está visible (según `showVideo`/`hideVideo`/la X). */
  private videoVisible = false
  /** La ventana de video se mostró alguna vez en esta sesión (solo entonces se guarda su posición). */
  private videoShown = false
  /**
   * Pantalla completa que falta aplicar en el próximo `showVideo()`: la guardada al crear la
   * ventana, o la que tenía al ocultarse (`hideVideo` la quita antes de ocultar).
   */
  private restoreFullscreen = false
  /** Cambia en cada `showVideo`/`hideVideo`: un `hideVideo` que espera no pisa un `showVideo` posterior. */
  private visibilityToken = 0
  /** Clave del CSS del aviso "sin video" insertado en el documento actual, o `undefined`. */
  private noVideoKey: string | undefined
  /** Hay un cambio del aviso "sin video" en curso. */
  private labelBusy = false
  private saveTimer: NodeJS.Timeout | undefined
  private readonly videoListeners = new Set<(visible: boolean) => void>()
  /** Hay un anuncio en curso y `adTimer` intenta omitirlo cada `AD_SKIP_INTERVAL_MS` (solo durante anuncios). */
  private adActive = false
  private adTimer: NodeJS.Timeout | undefined
  private adBusy = false
  /** Último EQ pedido por el renderer (en dB); se aplica en la página en cada carga/tema. */
  private eq: EqSettings | undefined
  /** `generación|videoId` donde ya quedó aplicado `eq` (vacío = aplicar en el próximo muestreo). */
  private eqApplied = ''
  private eqBusy = false

  constructor(private readonly options: YtPlayerOptions = {}) {
    this.session.setUserAgent(chromeUserAgent())
    // User-agent de Firefox y sin client hints, solo en las peticiones de la ventana de login.
    this.session.webRequest.onBeforeSendHeaders({ urls: GOOGLE_URLS }, (details, callback) => {
      const login = this.loginWindow
      if (!login || login.isDestroyed() || details.webContentsId !== login.webContents.id) {
        return callback({ requestHeaders: details.requestHeaders })
      }
      const headers = Object.fromEntries(
        Object.entries(details.requestHeaders).filter(([name]) => !/^sec-ch-ua/i.test(name))
      )
      headers['User-Agent'] = FIREFOX_USER_AGENT
      callback({ requestHeaders: headers })
    })
    // Publicidad: solo hosts publicitarios inequívocos (ver adblock.ts); no toca el login de Google.
    this.session.webRequest.onBeforeRequest((details, callback) => {
      let block = false
      try {
        block = adBlockEnabled(this.options.blockAds?.()) && isAdRequest(details.url)
      } catch {
        block = false
      }
      callback({ cancel: block })
    })
    // Reproducir no necesita ningún permiso: el autoplay con sonido lo da `autoplayPolicy` (no es
    // un permiso) y la salida de audio por defecto no se pide. Se niega todo (cámara, micrófono,
    // notificaciones, MIDI, portapapeles, etc.), tanto al pedirlo como al consultarlo; comprobado
    // que la reproducción, el volumen y la detección de errores siguen funcionando.
    this.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
    this.session.setPermissionCheckHandler(() => false)
    // Ninguna página de Google/YouTube puede abrir un diálogo de descarga.
    this.session.on('will-download', (event) => event.preventDefault())
  }

  /** Sin ventanas nuevas y solo YouTube/Google en el marco principal (los iframes no se tocan). */
  private guard(contents: WebContents): void {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event) => {
      if (event.isMainFrame && !isYtAllowedUrl(event.url)) event.preventDefault()
    })
    contents.on('will-redirect', (event) => {
      if (event.isMainFrame && !isYtAllowedUrl(event.url)) event.preventDefault()
    })
  }

  /**
   * Áreas útiles (DIP) de los monitores conectados. Primero la del monitor donde está la ventana
   * principal (`options.preferredBounds`), o si no la del principal: sin posición guardada (o con
   * su monitor desconectado) la ventana de video va ahí. `getAllDisplays()` no garantiza orden.
   */
  private workAreas(): Rect[] {
    let preferred = screen.getPrimaryDisplay().id
    try {
      const bounds = this.options.preferredBounds?.()
      if (bounds) preferred = screen.getDisplayMatching(bounds).id
    } catch {
      // Sin ventana principal: el monitor principal.
    }
    const displays = screen.getAllDisplays()
    return [...displays.filter((d) => d.id === preferred), ...displays.filter((d) => d.id !== preferred)].map((d) => d.workArea)
  }

  /** `Settings.videoWindow` validado, o `undefined`. */
  private savedVideoWindow(): VideoWindowSettings | undefined {
    try {
      return sanitizeVideoWindow(this.options.loadVideoWindow?.())
    } catch {
      return undefined
    }
  }

  /** Título actual de la ventana de video (el tema que suena); se reaplica si la ventana se recrea. */
  private videoTitle = VIDEO_TITLE

  /** Pone el título del tema en la barra de la ventana de video (la página no lo cambia). */
  setVideoTitle(raw: unknown): void {
    this.videoTitle = videoWindowTitle(raw)
    if (this.window && !this.window.isDestroyed()) this.window.setTitle(this.videoTitle)
  }

  private create(): BrowserWindow {
    const saved = this.savedVideoWindow()
    const bounds = fitToWorkAreas(saved, this.workAreas(), VIDEO_DEFAULT_SIZE)
    this.restoreFullscreen = saved?.fullscreen === true
    const window = new BrowserWindow({
      show: false,
      ...bounds,
      minWidth: VIDEO_MIN_SIZE.width,
      minHeight: VIDEO_MIN_SIZE.height,
      title: this.videoTitle,
      backgroundColor: '#000000',
      resizable: true,
      fullscreenable: true,
      webPreferences: {
        session: this.session,
        // Sigue sonando e informando el tiempo aunque esté oculta.
        backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required',
        contextIsolation: true,
        sandbox: true
      }
    })
    // Sin menú (ni Alt para mostrarlo, ni sus atajos de recargar/herramientas de desarrollo).
    window.setMenu(null)
    window.on('page-title-updated', (event) => event.preventDefault())
    // La X solo oculta: el reproductor sigue vivo y sonando.
    window.on('close', (event) => {
      if (this.window === window) {
        event.preventDefault()
        void this.hideVideo()
      }
    })
    const save = (): void => this.scheduleSave()
    window.on('move', save)
    window.on('resize', save)
    window.on('enter-full-screen', save)
    window.on('leave-full-screen', save)
    const contents = window.webContents
    this.guard(contents)
    // CSS del modo video en cada documento nuevo (las navegaciones dentro de la página —SPA— lo
    // conservan: el CSS insertado no está en el DOM, YouTube no puede pisarlo al re-renderizar).
    contents.on('dom-ready', () => {
      if (this.window !== window) return
      // Documento nuevo: el aviso "sin video" del anterior ya no existe.
      this.noVideoKey = undefined
      void contents.insertCSS(VIDEO_CSS, { cssOrigin: 'user' }).catch(() => undefined)
    })
    // Ni ratón ni teclado llegan a la página; doble clic / F11 / Esc = pantalla completa.
    contents.on('before-mouse-event', (event, mouse) => {
      event.preventDefault()
      if (mouse.type !== 'mouseDown' || mouse.button !== 'left') return
      if (mouse.clickCount === 2) {
        // Doble clic = pantalla completa: se cancela el play/pausa del primer clic.
        this.cancelPendingClick()
        this.toggleFullscreen()
      } else if (mouse.clickCount === 1) {
        // Un clic alterna play/pausa (lo hace Winamp, para que sus botones y la lista sigan
        // sincronizados); se espera un poco por si es el primer clic de un doble clic.
        this.cancelPendingClick()
        this.clickTimer = setTimeout(() => {
          this.clickTimer = undefined
          for (const listener of this.clickListeners) listener()
        }, VIDEO_CLICK_DELAY_MS)
      }
    })
    contents.on('before-input-event', (event, input) => {
      if (input.alt) return
      event.preventDefault()
      if (input.type !== 'keyDown' || input.isAutoRepeat) return
      if (input.key === 'F11') this.toggleFullscreen()
      else if (input.key === 'Escape' && window.isFullScreen()) window.setFullScreen(false)
    })
    contents.on('render-process-gone', () => {
      if (this.window === window) this.pageLost('La página de YouTube Music se cerró inesperadamente.')
    })
    contents.on('did-fail-load', (_event, errorCode, errorDescription, _url, isMainFrame) => {
      // -3 (ERR_ABORTED) es una navegación reemplazada por otra, no un fallo. Durante `ensure()`
      // el fallo ya lo informa su `loadURL`.
      if (!isMainFrame || errorCode === -3 || this.window !== window || !this.loaded) return
      this.pageLost(loadErrorMessage(errorDescription))
    })
    return window
  }

  /** La página del reproductor se perdió: la próxima orden la recarga y el renderer recibe `error`. */
  private pageLost(reason: string): void {
    this.ready = undefined
    this.loaded = false
    this.generation++
    if (this.current) {
      this.push({ videoId: this.current, state: 'error', positionMs: 0, durationMs: 0, ad: false, hasVideo: false, error: reason })
    }
  }

  // ---- Modo video ----

  private readonly clickListeners = new Set<() => void>()
  private clickTimer: ReturnType<typeof setTimeout> | undefined

  private cancelPendingClick(): void {
    if (this.clickTimer !== undefined) clearTimeout(this.clickTimer)
    this.clickTimer = undefined
  }

  /** Avisa de un clic simple en la ventana de video (alternar play/pausa). Devuelve la baja. */
  onVideoClick(listener: () => void): () => void {
    this.clickListeners.add(listener)
    return () => this.clickListeners.delete(listener)
  }

  /** Avisa cuando la ventana de video se muestra u oculta (incluida la X). Devuelve la baja. */
  onVideoVisible(listener: (visible: boolean) => void): () => void {
    this.videoListeners.add(listener)
    return () => this.videoListeners.delete(listener)
  }

  private setVideoVisible(visible: boolean): void {
    if (this.videoVisible === visible) return
    this.videoVisible = visible
    for (const listener of [...this.videoListeners]) listener(visible)
  }

  /**
   * Muestra la ventana de video (crea el reproductor si no existe, sin esperar a que cargue).
   * Siempre corrige primero la posición/tamaño normal para que quede dentro de un monitor
   * conectado (oculta nunca está en pantalla completa, ver `hideVideo`) y después, si hace falta,
   * vuelve a pantalla completa en el monitor donde quedó la ventana.
   */
  async showVideo(): Promise<void> {
    if (this.disposed) throw new Error('YouTube Music está cerrado')
    const ready = this.ensure()
    ready.catch(() => undefined)
    const window = this.window
    if (!window || window.isDestroyed()) throw new Error('YouTube Music no está abierto')
    this.visibilityToken++
    if (window.isMinimized()) window.restore()
    // Ya visible y en pantalla completa: está en un monitor conectado, no se toca.
    if (!(window.isVisible() && window.isFullScreen())) {
      const current = window.getNormalBounds()
      const target = fitToWorkAreas(current, this.workAreas(), VIDEO_DEFAULT_SIZE)
      const same =
        target.x === current.x && target.y === current.y && target.width === current.width && target.height === current.height
      if (!same) window.setBounds(target)
    }
    // Sin tomar el foco: casi siempre la muestra el interruptor VIDEO al cambiar de tema, y esta
    // ventana se traga todas las teclas (sin Alt); con el foco, Winamp perdería sus atajos
    // (z/x/c/v/b, Ctrl+K, Ctrl+Shift+V…) o el usuario perdería lo que escribe. Para F11/Esc o el
    // doble clic basta con hacer clic en ella.
    window.showInactive()
    this.videoShown = true
    if (this.restoreFullscreen) {
      this.restoreFullscreen = false
      window.setFullScreen(true)
    }
    this.setVideoVisible(true)
    // Por las dudas: si `#movie_player` no ocupa la ventana (CSS perdido), se vuelve a insertar.
    if (this.loaded) {
      const covers = await this.run<boolean | null>(COVERS_SCRIPT).catch(() => null)
      if (covers === false && this.window === window && !window.isDestroyed()) {
        await window.webContents.insertCSS(VIDEO_CSS, { cssOrigin: 'user' }).catch(() => undefined)
      }
    }
  }

  /**
   * Oculta la ventana de video (la música sigue) y guarda su posición. Si está en pantalla
   * completa, primero la guarda como tal, sale de pantalla completa (espera `leave-full-screen`,
   * máx. 1,5 s) y recuerda volver a ella en el próximo `showVideo()`: así nunca queda oculta en
   * pantalla completa sobre un monitor que podría desconectarse.
   */
  async hideVideo(): Promise<void> {
    const window = this.window
    const token = ++this.visibilityToken
    if (window && !window.isDestroyed() && window.isVisible()) {
      this.saveNow()
      if (window.isFullScreen()) {
        this.restoreFullscreen = true
        await new Promise<void>((resolve) => {
          const done = (): void => {
            clearTimeout(timer)
            window.off('leave-full-screen', done)
            resolve()
          }
          const timer = setTimeout(done, 1500)
          window.once('leave-full-screen', done)
          window.setFullScreen(false)
        })
        // Un `showVideo()` llegó mientras tanto: manda él.
        if (token !== this.visibilityToken || window.isDestroyed()) return
      }
      window.hide()
    }
    this.setVideoVisible(false)
  }

  /**
   * Aviso "Este tema no tiene video" en la ventana, según el mismo `hasVideo` que recibe el
   * renderer (única fuente de verdad: `musicVideoType`). Se inserta/quita como CSS (`NO_VIDEO_CSS`),
   * sin tocar el DOM de la página.
   */
  private async updateNoVideoLabel(state: YtPlayerState): Promise<void> {
    const window = this.window
    if (this.labelBusy || !window || window.isDestroyed()) return
    const want = showsNoVideoLabel(state, this.current)
    if (want === (this.noVideoKey != null)) return
    this.labelBusy = true
    try {
      if (want) {
        this.noVideoKey = await window.webContents.insertCSS(NO_VIDEO_CSS, { cssOrigin: 'user' })
      } else {
        const key = this.noVideoKey
        this.noVideoKey = undefined
        if (key) await window.webContents.removeInsertedCSS(key)
      }
    } catch {
      // Página recargándose: el próximo muestreo lo corrige.
    } finally {
      this.labelBusy = false
    }
  }

  private toggleFullscreen(): void {
    const window = this.window
    if (window && !window.isDestroyed() && window.isVisible()) window.setFullScreen(!window.isFullScreen())
  }

  private scheduleSave(): void {
    if (!this.videoShown) return
    if (this.saveTimer != null) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => this.saveNow(), SAVE_DEBOUNCE_MS)
  }

  /** Guarda ya posición/tamaño normal (sin pantalla completa ni maximizado) y la pantalla completa. */
  private saveNow(): void {
    if (this.saveTimer != null) clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    const window = this.window
    if (!this.videoShown || !window || window.isDestroyed() || !this.options.saveVideoWindow) return
    const { x, y, width, height } = window.getNormalBounds()
    try {
      // Oculta tras salir de pantalla completa (`restoreFullscreen`) sigue contando como tal.
      this.options.saveVideoWindow({ x, y, width, height, fullscreen: window.isFullScreen() || this.restoreFullscreen })
    } catch (error) {
      console.error('No se pudo guardar la ventana de video', error)
    }
  }

  /** Carga music.youtube.com (una vez) y espera a su reproductor. */
  ensure(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('YouTube Music está cerrado'))
    if (!this.window || this.window.isDestroyed()) {
      this.window = this.create()
      this.ready = undefined
    }
    if (!this.ready) {
      const window = this.window
      const generation = ++this.generation
      this.loaded = false
      // La página nueva ya usa la sesión actual.
      this.pendingReload = false
      const ready = (async () => {
        await window.loadURL(HOME).catch((error: unknown) => {
          // ERR_ABORTED: otra navegación reemplazó a esta (p. ej. la propia página se redirige o se
          // recarga tras un cambio de sesión). No es un fallo: se espera al reproductor igual.
          if (/ERR_ABORTED/.test(error instanceof Error ? error.message : String(error))) return
          console.error('No se pudo cargar music.youtube.com', error)
          throw new Error(loadErrorMessage(error))
        })
        const until = Date.now() + READY_TIMEOUT_MS
        while (Date.now() < until) {
          // Si entretanto se cerró (dispose) o se reemplazó la ventana, no seguir esperando.
          if (this.window !== window || window.isDestroyed()) throw new Error('YouTube Music está cerrado')
          if (await this.run<boolean>(`!!document.querySelector('#movie_player')`).catch(() => false)) {
            if (this.generation === generation) this.loaded = true
            return
          }
          await new Promise((r) => setTimeout(r, 300))
        }
        console.error('music.youtube.com cargó pero sin #movie_player tras', READY_TIMEOUT_MS, 'ms:', window.webContents.getURL())
        throw new Error('YouTube Music no cargó. Revisa la conexión a internet.')
      })()
      this.ready = ready
      ready.catch(() => {
        if (this.ready === ready) this.ready = undefined
      })
    }
    return this.ready
  }

  private run<T>(script: string): Promise<T> {
    const window = this.window
    if (!window || window.isDestroyed()) return Promise.reject(new Error('YouTube Music no está abierto'))
    return window.webContents.executeJavaScript(script, true) as Promise<T>
  }

  /** Ejecuta `body` con `p` = `#movie_player`, tras cargar la página (la crea si hace falta). */
  private async withPlayer<T = unknown>(body: string): Promise<T> {
    await this.ensure()
    return this.run<T>(`((p) => { ${body} })(document.querySelector('#movie_player'))`)
  }

  /** Igual que `withPlayer` pero no crea la ventana: si nunca se abrió, no hace nada. */
  private async ifOpen(body: string): Promise<void> {
    if (!this.ready) return
    await this.withPlayer(body)
  }

  /**
   * Carga un video; con `autoPlay` lo reproduce (`loadVideoById`), si no lo deja listo
   * (`cueVideoById`). `startMs`: posición inicial (para reanudar tras una recarga).
   */
  async load(videoId: string, autoPlay = true, startMs = 0): Promise<void> {
    if (!isVideoId(videoId)) throw new Error('Video de YouTube no válido')
    // Recarga aplazada por un cambio de sesión: se hace ahora, entre un tema y otro.
    if (this.pendingReload && this.loaded) this.ready = undefined
    this.current = videoId
    this.resumeMs = Math.max(0, Number.isFinite(startMs) ? startMs : 0)
    await this.withPlayer(`
      if (!p.__winapHooked) {
        p.__winapHooked = true
        p.addEventListener('onError', (code) => { window.__winapYtError = code })
      }
      window.__winapYtError = null
      p.setVolume(${this.volume})
      if (${this.volume} > 0 && p.isMuted()) p.unMute()
      p.${autoPlay ? 'loadVideoById' : 'cueVideoById'}(${JSON.stringify(videoId)}, ${this.resumeMs / 1000})
    `)
  }

  /** Reanuda; si la página perdió el video (recarga, caída) lo vuelve a cargar donde estaba. */
  async play(): Promise<void> {
    if (this.current) {
      const hasVideo =
        !this.pendingReload &&
        this.loaded &&
        (await this.run<boolean>(
          `(() => { const p = document.querySelector('#movie_player'); return !!p && !!p.getVideoData && p.getVideoData().video_id === ${JSON.stringify(this.current)} })()`
        ).catch(() => false))
      if (!hasVideo) return this.load(this.current, true, this.resumeMs)
    }
    await this.withPlayer('p.playVideo()')
  }

  pause = (): Promise<void> => this.ifOpen('p.pauseVideo()')

  stop(): Promise<void> {
    this.resumeMs = 0
    return this.ifOpen('p.stopVideo()')
  }

  seek(positionMs: number): Promise<void> {
    this.resumeMs = Math.max(0, Number.isFinite(positionMs) ? positionMs : 0)
    return this.ifOpen(`p.seekTo(${this.resumeMs / 1000}, true)`)
  }

  /** Volumen 0..1 (`setVolume(0..100)` del reproductor). Se recuerda para las próximas cargas. */
  setVolume(volume: number): Promise<void> {
    this.volume = Math.round(Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 1)) * 100)
    return this.ifOpen(`p.setVolume(${this.volume}); if (${this.volume} > 0 && p.isMuted()) p.unMute()`)
  }

  /**
   * Ecualizador, balance y mono para el audio de YouTube (ver `@shared/equalizer`): se recuerda y se aplica en la
   * página si está abierta (no la crea). Se vuelve a aplicar solo en cada página nueva o tema
   * nuevo desde el sondeo (`tick`).
   */
  async setEq(eq: EqSettings): Promise<void> {
    this.eq = eq
    this.eqApplied = ''
    if (this.loaded) await this.applyEq()
  }

  /** Aplica `eq` en la página actual (sin solaparse; nunca rechaza). */
  private async applyEq(): Promise<void> {
    const eq = this.eq
    if (!eq || this.eqBusy || !this.loaded) return
    this.eqBusy = true
    const key = `${this.generation}|${this.current}`
    try {
      let timer: NodeJS.Timeout | undefined
      const timeout = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), STATUS_TIMEOUT_MS)))
      const result = await Promise.race([this.run<unknown>(buildEqScript(eq)).catch(() => null), timeout])
      clearTimeout(timer)
      if (this.eq !== eq) return // llegó otro EQ mientras tanto: lo aplica el próximo muestreo
      if (eqApplyDone(result)) {
        this.eqApplied = key
        const r = result as { ok?: boolean; reason?: string }
        if (r.ok !== true) console.error('Ecualizador de YouTube no disponible:', r.reason)
      }
    } finally {
      this.eqBusy = false
    }
  }

  /** Estado actual, o `null` si el reproductor no está abierto/listo. */
  async status(): Promise<YtPlayerState | null> {
    if (!this.ready) return null
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), STATUS_TIMEOUT_MS)))
    try {
      const raw = await Promise.race([this.run<RawStatus | null>(STATUS_SCRIPT).catch(() => null), timeout])
      if (!raw) return null
      const state = toPlayerState(raw)
      if (state.videoId === this.current && !state.ad && state.positionMs > 0 && state.state !== 'ended') {
        this.resumeMs = state.positionMs
      }
      return state
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Suscribe a los cambios de estado: sondea cada ~500 ms solo mientras haya suscriptores (y no
   * crea la ventana: sin reproductor abierto no se envía nada). Devuelve la baja.
   */
  watch(listener: (s: YtPlayerState) => void): () => void {
    this.watchers.add(listener)
    this.lastSent = ''
    if (this.timer == null) this.timer = setInterval(() => void this.tick(), POLL_MS)
    return () => {
      this.watchers.delete(listener)
      if (this.watchers.size === 0) this.stopPolling()
    }
  }

  private stopPolling(): void {
    if (this.timer != null) clearInterval(this.timer)
    this.timer = undefined
    this.stopAdSkipper()
  }

  /**
   * Omitidor de anuncios: arranca un intervalo corto (solo mientras `ad` es true) que pulsa
   * "Omitir" en cuanto aparece y, de respaldo, silencia/acelera/salta el anuncio. Al terminar el
   * anuncio se detiene y restaura mute y velocidad. Fuera de anuncios no corre nada.
   */
  private updateAdSkipper(ad: boolean): void {
    if (ad && !this.adActive) {
      this.adActive = true
      void this.skipAdStep()
      this.adTimer = setInterval(() => void this.skipAdStep(), AD_SKIP_INTERVAL_MS)
    } else if (!ad && this.adActive) {
      this.stopAdSkipper()
    }
  }

  private stopAdSkipper(): void {
    if (this.adTimer != null) clearInterval(this.adTimer)
    this.adTimer = undefined
    if (!this.adActive) return
    this.adActive = false
    void this.runWithTimeout(buildAdRestoreScript())
  }

  private async skipAdStep(): Promise<void> {
    if (this.adBusy || !this.window || this.window.isDestroyed()) return
    this.adBusy = true
    try {
      await this.runWithTimeout(buildAdSkipScript())
    } finally {
      this.adBusy = false
    }
  }

  /** `run` con el mismo tope que el sondeo; nunca rechaza. */
  private async runWithTimeout(script: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), STATUS_TIMEOUT_MS)))
    try {
      await Promise.race([this.run<unknown>(script).catch(() => null), timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  private push(state: YtPlayerState): void {
    const json = JSON.stringify(state)
    if (json === this.lastSent) return
    this.lastSent = json
    for (const listener of [...this.watchers]) listener(state)
  }

  private async tick(): Promise<void> {
    if (this.polling) return
    this.polling = true
    try {
      const state = await this.status()
      if (state) {
        this.updateAdSkipper(state.ad)
        this.push(state)
        void this.updateNoVideoLabel(state)
        // Página nueva (recarga) o tema nuevo: el grafo del EQ puede no existir; se reaplica. Con un
        // EQ plano y sin grafo el script no crea nada (sin coste ni riesgo).
        if (this.eq && this.eqApplied !== `${this.generation}|${this.current}`) void this.applyEq()
      }
    } finally {
      this.polling = false
    }
  }

  /** "name=value; …" de todas las cookies de youtube.com, para autenticar el catálogo. */
  async cookie(): Promise<string> {
    const cookies = await this.session.cookies.get({ domain: 'youtube.com' })
    return cookies.map((c) => `${c.name}=${c.value}`).join('; ')
  }

  /** La sesión cambió: recarga el reproductor ahora si no está sonando, si no la aplaza (ver arriba). */
  private async afterSessionChange(): Promise<void> {
    if (!this.window || this.window.isDestroyed() || !this.ready) return
    if (!this.loaded) {
      // Aún cargando: esa carga pudo empezar con la sesión vieja; se recarga en la próxima orden.
      this.pendingReload = true
      return
    }
    const state = await this.status()
    const sounding = state != null && (state.ad || state.state === 'playing' || state.state === 'buffering')
    if (sounding) {
      this.pendingReload = true
      return
    }
    this.ready = undefined
    await this.ensure()
  }

  /** Muestra el login de Google en su propia ventana; se resuelve cuando hay cookies de sesión. */
  login(): Promise<void> {
    if (!this.signIn) {
      const signIn = this.runLogin()
      this.signIn = signIn
      const clear = (): void => {
        if (this.signIn === signIn) this.signIn = undefined
      }
      signIn.then(clear, clear)
    }
    return this.signIn
  }

  private async runLogin(): Promise<void> {
    if (this.disposed) throw new Error('YouTube Music está cerrado')
    const window = new BrowserWindow({
      show: false,
      width: 520,
      height: 720,
      title: 'Iniciar sesión en YouTube',
      autoHideMenuBar: true,
      webPreferences: { session: this.session, contextIsolation: true, sandbox: true }
    })
    this.loginWindow = window
    this.guard(window.webContents)
    window.webContents.setUserAgent(FIREFOX_USER_AGENT)
    const done = new Promise<void>((resolve, reject) => {
      const check = async (): Promise<void> => {
        if (/(^|; )(__Secure-3PAPISID|SAPISID)=/.test(await this.cookie())) {
          cleanup()
          resolve()
        }
      }
      const onCookie = (): void => void check().catch(() => undefined)
      // Cerrar la ventana (la destruye) = cancelar.
      const onClosed = (): void => {
        cleanup()
        reject(new Error('Inicio de sesión cancelado'))
      }
      const cleanup = (): void => {
        this.session.cookies.off('changed', onCookie)
        window.off('closed', onClosed)
      }
      this.session.cookies.on('changed', onCookie)
      window.once('closed', onClosed)
      onCookie()
    })
    // Que nunca quede un rechazo sin manejar (p. ej. si algo falla antes de esperarlo).
    done.catch(() => undefined)
    window.center()
    window.show()
    try {
      // `loadURL` rechaza también con ERR_ABORTED cuando Google redirige; eso no es un fallo del
      // login. Si la página no carga, el usuario cierra la ventana y `done` se rechaza.
      void window.loadURL(LOGIN).catch(() => undefined)
      await done
    } finally {
      if (this.loginWindow === window) this.loginWindow = undefined
      if (!window.isDestroyed()) window.destroy()
    }
    await this.session.cookies.flushStore()
    await this.afterSessionChange()
  }

  /**
   * Inicia sesión con la sesión del navegador del usuario (cuentas a las que Google no deja
   * entrar aquí, p. ej. solo con passkey). `text`: las cookies de music.youtube.com como
   * encabezado "cookie:", export cookies.txt o export JSON.
   */
  async importCookies(text: string): Promise<void> {
    const cookies = parseCookies(text)
    if (!cookies.some((c) => /^(__Secure-3PAPISID|SAPISID)$/.test(c.name))) {
      throw new Error('Eso no tiene la sesión de YouTube (falta la cookie SAPISID). Revisa que hayas iniciado sesión y copia todo.')
    }
    if (this.disposed) throw new Error('YouTube Music está cerrado')
    // Todo o nada: `parseCookies` ya validó nombres y valores antes de tocar la sesión; si aun así
    // `cookies.set` falla a mitad, se deshace lo escrito y se restauran las cookies anteriores.
    const url = 'https://music.youtube.com/'
    const previous = await this.session.cookies.get({ domain: 'youtube.com' })
    const expirationDate = Date.now() / 1000 + 365 * 24 * 3600
    const written: string[] = []
    try {
      for (const { name, value } of cookies) {
        await this.session.cookies.set({
          url,
          domain: '.youtube.com',
          path: '/',
          name,
          value,
          secure: true,
          httpOnly: !/PAPISID$|^SAPISID$/.test(name),
          sameSite: 'no_restriction',
          expirationDate
        })
        written.push(name)
      }
    } catch {
      for (const name of written) await this.session.cookies.remove(url, name).catch(() => undefined)
      for (const c of previous.filter((c) => written.includes(c.name))) {
        await this.session.cookies
          .set({
            url: `https://${(c.domain ?? 'youtube.com').replace(/^\./, '')}${c.path ?? '/'}`,
            domain: c.domain,
            path: c.path,
            name: c.name,
            value: c.value,
            secure: c.secure,
            httpOnly: c.httpOnly,
            sameSite: c.sameSite,
            expirationDate: c.expirationDate
          })
          .catch(() => undefined)
      }
      throw new Error('No se pudo importar la sesión de YouTube: no se cambió nada.')
    }
    // Chromium escribe las cookies a disco de forma diferida: no perder la sesión si se mata la app.
    await this.session.cookies.flushStore()
    // Un login pendiente ya no hace falta.
    if (this.loginWindow && !this.loginWindow.isDestroyed()) this.loginWindow.destroy()
    await this.afterSessionChange()
  }

  async logout(): Promise<void> {
    await this.session.clearStorageData()
    await this.afterSessionChange()
  }

  /** Cierra todo (idempotente). Antes guarda la posición de la ventana de video si se mostró. */
  dispose(): void {
    if (!this.disposed) this.saveNow()
    if (this.saveTimer != null) clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    this.disposed = true
    this.stopPolling()
    this.watchers.clear()
    this.videoListeners.clear()
    void this.session.cookies.flushStore().catch(() => undefined)
    const window = this.window
    this.window = undefined
    this.ready = undefined
    this.loaded = false
    if (window && !window.isDestroyed()) window.destroy()
    const login = this.loginWindow
    this.loginWindow = undefined
    if (login && !login.isDestroyed()) login.destroy()
  }
}
