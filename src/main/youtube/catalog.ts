import type { Innertube } from 'youtubei.js'
import { isVideoId } from '@shared/download'
import { isMixList, isYouTubeUrl, parseYouTubeLink, playlistEditId } from '@shared/youtube'
import type { YtCollection, YtLinkTarget, YtSearchResults, YtTrack } from '@shared/types'

/**
 * Catálogo de YouTube Music y biblioteca del usuario vía InnerTube (la API que usa la propia
 * página de music.youtube.com), con youtubei.js. No hay API pública de música: si algo se
 * rompe, se rompe aquí. Todo error sale como `Error` con un mensaje en español apto para mostrar.
 */

// Los modelos de youtubei.js son uniones poco tipadas; solo los campos que se usan.
interface Text {
  toString(): string
}
interface Thumb {
  url: string
  width?: number
}
export interface Item {
  id?: string
  /** Elementos de la cola "siguientes" (PlaylistPanelVideo) usan video_id en lugar de id. */
  video_id?: string
  title?: string | Text
  name?: string
  subtitle?: Text
  author?: { name?: string }
  artists?: ({ name?: string } | null)[]
  album?: { name?: string }
  duration?: { seconds?: number; text?: string }
  thumbnails?: Thumb[]
  thumbnail?: { contents?: Thumb[] } | Thumb[]
  flex_columns?: { title?: Text }[]
}

export const MAX_PLAYLIST_PAGES = 10
/** Tiempo límite de CADA petición de red (no de la operación completa). */
export const CALL_TIMEOUT_MS = 15_000
/**
 * Plazo total para paginar: pasado, no se lanzan más peticiones y se devuelve lo reunido.
 * Una lista puede quedar cortada por este plazo o por MAX_PLAYLIST_PAGES (~100 temas por página);
 * el resultado sigue siendo `YtTrack[]` (sin indicador de truncado a propósito: es un tope de seguridad).
 */
export const PAGINATION_DEADLINE_MS = 60_000
export const MAX_QUERY = 200
export const MAX_URL = 2048
export const MAX_COOKIE_TEXT = 200_000

export const NEEDS_LOGIN = 'Inicia sesión en YouTube Music para ver tus listas'
const OFFLINE = 'No se pudo conectar con YouTube. Revisa tu conexión a internet.'
const TIMEOUT = 'YouTube tardó demasiado en responder. Inténtalo de nuevo.'
const GENERIC = 'YouTube no respondió como se esperaba. Inténtalo de nuevo.'
export const NEEDS_LOGIN_EDIT = 'Inicia sesión en YouTube (Mi cuenta) para agregar a tus listas'
export const NEEDS_LOGIN_LIKE = 'Inicia sesión en YouTube (Mi cuenta) para dar Me gusta'
export const NOT_EDITABLE = 'No puedes agregar a esa lista: no es tuya o no se puede editar. Elige una de tus playlists.'
const ACCESS_RE = /\b(400|401|403)\b|forbidden|permission|not allowed|not authorized|unauthori[sz]ed/i
const NOT_FOUND = 'No encontré ese contenido en YouTube (puede ser privado, eliminado o no estar disponible).'

/** Error con mensaje ya legible: no se vuelve a traducir. */
export class YtCatalogError extends Error {}

const UNAVAILABLE = 'El catálogo de YouTube no está disponible en esta instalación (falta youtubei.js).'
let library: Promise<typeof import('youtubei.js')> | undefined
/**
 * youtubei.js se importa recién al usarlo (import dinámico): si falta o no carga, solo falla el
 * catálogo con un mensaje legible y la app (y la música local) arrancan igual.
 */
function loadLibrary(): Promise<typeof import('youtubei.js')> {
  if (!library) {
    const pending = import('youtubei.js').catch((error: unknown) => {
      console.error('No se pudo cargar youtubei.js', error)
      if (library === pending) library = undefined
      throw new YtCatalogError(UNAVAILABLE)
    })
    library = pending
  }
  return library
}

const text = (value: string | Text | undefined): string => (value == null ? '' : String(value)).trim()
const columns = (item: Item): string[] => (item.flex_columns ?? []).map((c) => text(c.title))
/** "Álbum • Soda Stereo • 1984" → "Soda Stereo • 1984" */
const withoutKind = (value: string): string => value.replace(/^[^•]+•\s*/, '')

function artwork(item: Item): string | undefined {
  const list = Array.isArray(item.thumbnail) ? item.thumbnail : (item.thumbnail?.contents ?? item.thumbnails ?? [])
  return [...list].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url
}

/** "3:45" → 225; "1:02:03" → 3723; texto no numérico → 0. */
export function seconds(value: string): number {
  const parts = value.split(':').map((p) => (p.trim() === '' ? NaN : Number(p)))
  if (!parts.length || parts.some(Number.isNaN)) return 0
  return parts.reduce((total, part) => total * 60 + part, 0)
}

/** Video semilla de un mix (`RD<id>` o `RDAMVM<id>`); undefined si no es un mix de ese tipo. */
export function mixSeedVideo(listId: string): string | undefined {
  return /^RD(?:AMVM)?([\w-]{11})$/.exec(listId)?.[1]
}

/** Pista desde un elemento de InnerTube; sin id de video válido (11 caracteres) se descarta. */
export function toTrack(item: Item, fallbackArtist = '', fallbackAlbum?: string): YtTrack | undefined {
  if (!item.id || !/^[\w-]{11}$/.test(item.id)) return undefined
  const cols = columns(item)
  const durationText = item.duration?.text ?? cols.find((c) => /^\d+:\d\d(:\d\d)?$/.test(c)) ?? ''
  return {
    id: item.id,
    title: text(item.title) || cols[0] || '',
    artist: item.artists?.map((a) => a?.name).filter(Boolean).join(', ') || item.author?.name || fallbackArtist || cols[1] || '',
    album: item.album?.name ?? fallbackAlbum,
    durationMs: (item.duration?.seconds ?? seconds(durationText)) * 1000,
    artworkUrl: artwork(item)
  }
}

export function toCollection(item: Item, kind?: YtCollection['kind']): YtCollection | undefined {
  if (!item.id) return undefined
  const cols = columns(item)
  return {
    kind: kind ?? (isMixList(item.id) ? 'mix' : 'playlist'),
    id: item.id,
    name: text(item.title) || item.name || cols[0] || '',
    subtitle: item.author?.name || withoutKind(text(item.subtitle) || cols[1] || '') || undefined,
    artworkUrl: artwork(item)
  }
}

export const tracksOf = (items: Item[] | undefined, artist?: string, album?: string): YtTrack[] =>
  (items ?? []).map((item) => toTrack(item, artist, album)).filter((t): t is YtTrack => t != null)

export const collectionsOf = (items: Item[] | undefined, kind?: YtCollection['kind']): YtCollection[] =>
  (items ?? []).map((item) => toCollection(item, kind)).filter((c): c is YtCollection => c != null)

/** ¿Hay sesión? Hace falta la cookie SAPISID (o su variante segura). */
export const hasLogin = (cookie: string): boolean => /(^|; )(__Secure-3PAPISID|SAPISID)=/.test(cookie)

const NETWORK_RE =
  /fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|ERR_INTERNET|ERR_NETWORK|ERR_NAME_NOT_RESOLVED|network|offline|socket/i
const MISSING_RE = /not\s*found|404|unavailable|private|no longer|does not exist|nav_error/i

/** Cookies que definen la sesión; las demás (YSC, VISITOR_INFO, PSIDTS…) rotan sin cambiar quién es el usuario. */
const AUTH_COOKIE = /^(SID|HSID|SSID|APISID|SAPISID|LOGIN_INFO|__Secure-[13]P(?:API)?SID)$/

/** Clave estable de la sesión: solo las cookies de autenticación, ordenadas. '' = anónimo. */
export function authKey(cookie: string): string {
  return cookie
    .split(';')
    .map((part) => part.trim())
    .filter((part) => AUTH_COOKIE.test(part.split('=')[0]))
    .sort()
    .join('; ')
}

/** Traduce cualquier fallo a un mensaje legible; nunca incluye cookies ni cabeceras. */
export function friendlyError(error: unknown): Error {
  if (error instanceof YtCatalogError) return error
  const cause = error instanceof Error ? String((error as { cause?: unknown }).cause ?? '') : ''
  const message = error instanceof Error ? `${error.name} ${error.message} ${cause}` : String(error)
  if (NETWORK_RE.test(message)) return new YtCatalogError(OFFLINE)
  if (MISSING_RE.test(message)) return new YtCatalogError(NOT_FOUND)
  return new YtCatalogError(GENERIC)
}

/** Corta una llamada de red que no responde. */
export function withTimeout<T>(promise: Promise<T>, ms = CALL_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new YtCatalogError(TIMEOUT)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

// ---- Validación de entrada (todo lo que llega por IPC) ------------------------------------

export function validQuery(value: unknown): string {
  if (typeof value !== 'string') throw new YtCatalogError('Búsqueda no válida')
  const query = value.trim()
  if (!query) throw new YtCatalogError('Escribe algo para buscar')
  if (query.length > MAX_QUERY) throw new YtCatalogError('La búsqueda es demasiado larga')
  return query
}

export function validUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new YtCatalogError('Pega un link de YouTube')
  if (value.length > MAX_URL) throw new YtCatalogError('Ese link es demasiado largo')
  return value.trim()
}

/** Id de playlist, mix o álbum (`browseId`): `[\w-]{2,64}`. */
export function validCollectionId(value: unknown): string {
  if (typeof value !== 'string' || !/^[\w-]{2,64}$/.test(value)) throw new YtCatalogError('Lista de YouTube no válida')
  return value
}

export function validCookieText(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new YtCatalogError('Pega las cookies de YouTube')
  if (value.length > MAX_COOKIE_TEXT) throw new YtCatalogError('Ese texto es demasiado largo')
  return value
}

/** Los álbumes de YouTube Music se piden por `MPREb_…`; todo lo demás es una playlist o mix. */
const isAlbumId = (id: string): boolean => id.startsWith('MPREb_')

export class YtCatalog {
  private client: Promise<Innertube> | undefined
  private authKey = ''

  /** `getCookie`: cabecera "name=value; …" de la sesión de youtube.com ('' si no hay). */
  constructor(private readonly getCookie: () => Promise<string>) {}

  /**
   * Cliente de InnerTube. Se recrea solo si cambió la sesión (login/logout/importación), no por
   * la rotación de cookies ajenas. La creación se comparte entre llamadas: si una espera se agota,
   * la creación sigue y se descarta de la caché, así no queda nada sin observar ni duplicado.
   */
  private async yt(): Promise<Innertube> {
    const cookie = await this.getCookie().catch(() => '')
    const key = authKey(cookie)
    if (key !== this.authKey || !this.client) {
      this.authKey = key
      const client = loadLibrary().then(({ Innertube }) =>
        Innertube.create({
          lang: 'es',
          location: 'AR',
          retrieve_player: false,
          ...(cookie ? { cookie } : {})
        })
      )
      // Una creación fallida (sin red) se reintenta en la siguiente llamada.
      client.catch(() => {
        if (this.client === client) this.client = undefined
      })
      this.client = client
    }
    const client = this.client
    try {
      return await withTimeout(client)
    } catch (error) {
      if (this.client === client) this.client = undefined
      throw error
    }
  }

  async loggedIn(): Promise<boolean> {
    return hasLogin(await this.getCookie().catch(() => ''))
  }

  /** Cada operación pública: errores traducidos. El tiempo límite va por petición (`req`). */
  private async run<T>(body: () => Promise<T>): Promise<T> {
    try {
      return await body()
    } catch (error) {
      throw friendlyError(error)
    }
  }

  private async ensureLogin(): Promise<void> {
    if (!(await this.loggedIn())) throw new YtCatalogError(NEEDS_LOGIN)
  }

  search(query: string): Promise<YtSearchResults> {
    return this.run(async () => {
      const yt = await this.yt()
      const shelf = async (type: 'song' | 'playlist'): Promise<Item[]> => {
        const result = await withTimeout(yt.music.search(query, { type }))
        return ((result.contents?.[0] as { contents?: Item[] } | undefined)?.contents ?? []) as Item[]
      }
      const [songs, playlists] = await Promise.allSettled([shelf('song'), shelf('playlist')])
      // Si ambas fallan es un fallo real (sin red…), no "sin resultados".
      if (songs.status === 'rejected' && playlists.status === 'rejected') throw songs.reason
      return {
        tracks: tracksOf(songs.status === 'fulfilled' ? songs.value : []),
        playlists: collectionsOf(playlists.status === 'fulfilled' ? playlists.value : [])
      }
    })
  }

  /** Convierte un link de YouTube / YouTube Music en pista y/o lista. */
  resolveLink(url: string): Promise<YtLinkTarget> {
    const parsed = parseYouTubeLink(url)
    if (!parsed) {
      return Promise.reject(
        new YtCatalogError(isYouTubeUrl(url) ? 'No pude leer ese link de YouTube' : 'Ese link no es de YouTube')
      )
    }
    return this.run(async () => {
      const yt = await this.yt()
      const [trackResult, collectionResult] = await Promise.allSettled([
        parsed.videoId ? this.linkTrack(yt, parsed.videoId) : Promise.resolve(undefined),
        parsed.listId ? this.linkCollection(yt, parsed.listId) : Promise.resolve(undefined)
      ])
      const track = trackResult.status === 'fulfilled' ? trackResult.value : undefined
      const collection = collectionResult.status === 'fulfilled' ? collectionResult.value : undefined
      // Solo falla si no se pudo resolver nada; si una mitad falla, se devuelve la otra.
      if (!track && !collection) {
        throw trackResult.status === 'rejected' ? trackResult.reason : (collectionResult as PromiseRejectedResult).reason ?? new YtCatalogError(NOT_FOUND)
      }
      return { ...(track ? { track } : {}), ...(collection ? { collection } : {}) }
    })
  }

  private async linkTrack(yt: Innertube, videoId: string): Promise<YtTrack> {
    type Basic = { title?: string; author?: string; duration?: number; thumbnail?: Thumb[] }
    let info: Basic | undefined
    try {
      info = (await withTimeout(yt.music.getInfo(videoId))).basic_info as Basic
    } catch {
      info = (await withTimeout(yt.getBasicInfo(videoId))).basic_info as Basic
    }
    if (!info?.title) throw new YtCatalogError(NOT_FOUND)
    return {
      id: videoId,
      title: info.title,
      artist: (info.author ?? '').replace(/ - Topic$/, ''),
      durationMs: (info.duration ?? 0) * 1000,
      artworkUrl: artwork({ thumbnails: info.thumbnail })
    }
  }

  private async linkCollection(yt: Innertube, listId: string): Promise<YtCollection> {
    const page = await withTimeout(yt.music.getPlaylist(listId))
    const header = page.header as { title?: Text } | undefined
    const kind = isMixList(listId) ? 'mix' : 'playlist'
    return {
      kind,
      id: listId,
      name: text(header?.title) || (kind === 'mix' ? 'Mix' : 'Playlist'),
      artworkUrl: header ? artwork(header as Item) : undefined
    }
  }

  /**
   * Páginas de una lista. Cada petición tiene su propio tiempo límite. Si una página posterior a
   * la primera falla, o se pasa del plazo total, se devuelve lo reunido hasta ahí.
   */
  private async playlistTracks(yt: Innertube, id: string, maxPages = MAX_PLAYLIST_PAGES): Promise<YtTrack[]> {
    const deadline = Date.now() + PAGINATION_DEADLINE_MS
    let page = await withTimeout(yt.music.getPlaylist(id))
    const items = [...((page.items ?? []) as Item[])]
    for (let i = 1; i < maxPages && page.has_continuation && Date.now() < deadline; i++) {
      try {
        page = await withTimeout(page.getContinuation())
      } catch {
        break
      }
      items.push(...((page.items ?? []) as Item[]))
    }
    return tracksOf(items)
  }

  collectionTracks(id: string): Promise<YtTrack[]> {
    return this.run(async () => {
      const yt = await this.yt()
      if (isAlbumId(id)) {
        const album = await withTimeout(yt.music.getAlbum(id))
        const header = album.header as { title?: Text; strapline_text_one?: Text } | undefined
        return tracksOf(album.contents as Item[], text(header?.strapline_text_one), text(header?.title))
      }
      // Los mixes son radios (YouTube Music no los expone como playlist: getPlaylist da 0 temas);
      // se piden como "siguientes" del video semilla, que trae unos 50 temas con la semilla primero.
      const seed = mixSeedVideo(id)
      if (seed) {
        const next = await withTimeout(yt.music.getUpNext(seed, true))
        const items = ((next.contents ?? []) as Item[]).map((item) => ({ ...item, id: item.video_id ?? item.id }))
        return tracksOf(items)
      }
      return this.playlistTracks(yt, id, MAX_PLAYLIST_PAGES)
    })
  }

  // ---- Biblioteca (necesita sesión) ---------------------------------------------------------

  likedTracks(): Promise<YtTrack[]> {
    return this.run(async () => {
      await this.ensureLogin()
      return this.playlistTracks(await this.yt(), 'LM')
    })
  }

  /**
   * Agrega un video al final de una playlist del usuario (se ve en YouTube). Los ids llegan por IPC
   * y se validan aquí. YouTube no avisa si el video ya estaba: se agrega otra vez.
   */
  addToPlaylist(playlistId: unknown, videoId: unknown): Promise<void> {
    return this.run(async () => {
      if (!isVideoId(videoId)) throw new YtCatalogError('Video de YouTube no válido')
      const id = playlistEditId(playlistId)
      if (!id) throw new YtCatalogError('Lista de YouTube no válida')
      if (!(await this.loggedIn())) throw new YtCatalogError(NEEDS_LOGIN_EDIT)
      const yt = await this.yt()
      try {
        await withTimeout(yt.playlist.addVideos(id, [videoId]))
      } catch (error) {
        if (error instanceof YtCatalogError) throw error
        const message = error instanceof Error ? `${error.name} ${error.message}` : String(error)
        if (/signed in/i.test(message)) throw new YtCatalogError(NEEDS_LOGIN_EDIT)
        if (NETWORK_RE.test(message)) throw friendlyError(error)
        if (ACCESS_RE.test(message)) throw new YtCatalogError(NOT_EDITABLE)
        throw friendlyError(error)
      }
    })
  }

  /**
   * "Me gusta" a un video con la cuenta de YouTube (cliente principal de InnerTube, el mismo que
   * usa el resto del catálogo). Es idempotente en YouTube; no hay "quitar" desde la app.
   */
  like(videoId: unknown): Promise<void> {
    return this.run(async () => {
      if (!isVideoId(videoId)) throw new YtCatalogError('Video de YouTube no válido')
      if (!(await this.loggedIn())) throw new YtCatalogError(NEEDS_LOGIN_LIKE)
      const yt = await this.yt()
      try {
        await withTimeout(yt.interact.like(videoId))
      } catch (error) {
        if (error instanceof YtCatalogError) throw error
        const message = error instanceof Error ? `${error.name} ${error.message}` : String(error)
        if (/signed in/i.test(message) || /\b(401|403)\b/.test(message)) throw new YtCatalogError(NEEDS_LOGIN_LIKE)
        throw friendlyError(error)
      }
    })
  }

  userPlaylists(): Promise<YtCollection[]> {
    return this.run(async () => {
      await this.ensureLogin()
      const yt = await this.yt()
      let library = await withTimeout(yt.music.getLibrary())
      const name = library.filters.find((f) => /playlist|lista/i.test(f))
      if (name) library = await withTimeout(library.applyFilter(name))
      const items: Item[] = []
      for (const section of library.contents ?? []) {
        items.push(...(((section as { contents?: Item[] }).contents ?? []) as Item[]))
      }
      // La grilla empieza con "Nueva playlist" y la lista automática "Me gusta".
      return collectionsOf(
        items.filter((i) => i.id && i.id !== 'VLLM' && i.id !== 'LM'),
        'playlist'
      )
    })
  }
}
