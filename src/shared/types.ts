import type { MuseumSkin } from './skins'
import type { YtTrackMetaMap } from './playlist'
import type { DownloadFormat, DownloadJob } from './download'
import type { AppCommand, AppSession, AppTarget } from './appRemote'
import type { SpotifyPlaylist, SpotifyTrack } from './spotify'
import type { EqSettings } from './equalizer'

/** Ajustes persistentes (`userData/settings.json`). */
export interface Settings {
  skinUrl?: string
  zoom?: number
  /** Rutas absolutas (local), `yt://<id>` (YouTube) y `spotify://<id>` (spotify-remote), en el orden de la lista. */
  playlist?: string[]
  /** Metadatos de los temas remotos de `playlist` (clave: videoId, o `spotify:<id>`). */
  ytTracks?: YtTrackMetaMap
  /** Última posición/tamaño (DIP, sin pantalla completa) de la ventana de video de YouTube. */
  videoWindow?: VideoWindowSettings
  /** Interruptor VIDEO: mostrar la ventana de video cuando suene un tema de YouTube con video. */
  videoMode?: boolean
  /** Carpeta de las descargas mp3/mp4 (por defecto Música\Winap-Mejorado). */
  downloadDir?: string
  /** Client ID de la app de desarrollador de Spotify del usuario (32 alfanuméricos, `isClientId`). */
  spotifyClientId?: string
  /** Modo mono (L+R a los dos canales) para el audio local y de YouTube. */
  monoMode?: boolean
  /** Bloquear anuncios de YouTube (peticiones publicitarias + omitir/acelerar anuncios). Por defecto activo. */
  blockAds?: boolean
}

/**
 * Origen de una entrada de la lista, deducido de su URL: `local` (`media://` / ruta absoluta),
 * `youtube` (`yt://<id>`) o `spotify-remote` (`spotify://<id>`: suena en la app de escritorio de
 * Spotify, nunca dentro de Webamp).
 */
export type PlaylistOrigin = 'local' | 'youtube' | 'spotify-remote'

/** Estado de la cuenta de Spotify para el diálogo. */
export interface SpotifyStatus {
  /** Client ID guardado ('' si no hay). */
  clientId: string
  /** Hay sesión (tokens guardados para ese Client ID). */
  connected: boolean
  /** `false` si `safeStorage` no puede cifrar: la sesión vive solo en memoria y se pierde al cerrar. */
  persistent: boolean
}

/** Posición y tamaño (DIP) de la ventana de video y si estaba en pantalla completa. */
export interface VideoWindowSettings {
  x: number
  y: number
  width: number
  height: number
  fullscreen: boolean
}

/** Resultado de elegir/soltar música: rutas de audio y si se recortó por algún tope. */
export interface LibraryResult {
  paths: string[]
  /** `true` si se alcanzó un tope (5000 archivos, 50 000 entradas o 15 s) y puede faltar música. */
  truncated: boolean
}

/** API expuesta por el preload en `window.api`. */
export interface Api {
  /** Ajusta la ventana al tamaño del conjunto Webamp (píxeles CSS, sin zoom). */
  fitWindow(size: { width: number; height: number }): void
  /** Cierra o minimiza la ventana nativa. */
  windowControl(action: 'close' | 'minimize'): void
  /**
   * Tamaño mínimo temporal (píxeles CSS) del contenido: lo usa el diálogo de skins para caber
   * aunque solo esté la ventana principal. `null` lo quita. Se llama solo al abrir/cerrar.
   */
  setMinContentSize(size: { width: number; height: number } | null): void
  getSettings(): Promise<Settings>
  /** Guarda la skin elegida (`undefined` = skin por defecto). */
  setSkin(url: string | undefined): Promise<void>
  /** Guarda el interruptor VIDEO. */
  setVideoMode(on: boolean): Promise<void>
  /** Guarda el modo mono (`Settings.monoMode`). */
  setMonoMode(on: boolean): Promise<void>
  /** Busca skins clásicas en el Skin Museum; sin conexión devuelve []. */
  searchSkins(query: string): Promise<MuseumSkin[]>
  /** Guarda un .wsz local en la caché y devuelve su URL `skin://`. */
  importSkinFile(data: ArrayBuffer): Promise<string>
  /** Diálogo "Archivos…": rutas absolutas de audio en orden natural, `[]` si se cancela. */
  pickFiles(): Promise<LibraryResult>
  /** Diálogo "Carpeta…": audio de la carpeta (recursivo), mismas reglas; máx. 5000 archivos. */
  pickFolder(): Promise<LibraryResult>
  /**
   * Expande rutas soltadas desde el Explorador (archivos y/o carpetas) a rutas de audio
   * ordenadas, recorriendo las carpetas en el proceso principal. Ignora lo que no sea audio.
   */
  expandPaths(paths: string[]): Promise<LibraryResult>
  /**
   * Guarda la lista de reproducción (rutas absolutas) en los ajustes. Se escribe el JSON
   * completo de ajustes de forma atómica en cada guardado (listas de miles de rutas = unos MB
   * como mucho); por eso el renderer lo llama con debounce y solo si la lista cambió.
   */
  savePlaylist(entries: string[], ytTracks: YtTrackMetaMap): Promise<void>
  /** Igual que `savePlaylist` pero síncrono: solo para el cierre de la página (beforeunload). */
  savePlaylistSync(entries: string[], ytTracks: YtTrackMetaMap): void
  /** Separa las rutas que existen en disco de las que ya no. */
  existingPaths(paths: string[]): Promise<{ present: string[]; missing: string[] }>
  /** Ruta real de un archivo soltado (`webUtils.getPathForFile`); '' si no tiene. */
  pathForDroppedFile(file: File): string

  // ---- YouTube (ventana oculta de music.youtube.com) ----
  /**
   * Carga un video en el reproductor oculto (lo crea la primera vez). Con `autoPlay` empieza a
   * sonar (puede haber un anuncio antes si no hay sesión). Rechaza si YouTube Music no carga.
   */
  ytLoad(videoId: string, autoPlay: boolean): Promise<void>
  ytPlay(): Promise<void>
  ytPause(): Promise<void>
  /** Detiene el video (`stopVideo`); no hace nada si el reproductor aún no existe. */
  ytStop(): Promise<void>
  ytSeek(positionMs: number): Promise<void>
  /** Volumen 0..1. */
  ytSetVolume(volume: number): Promise<void>
  /** Ecualizador (dB, ±12), balance (-1..1) y mono para el audio de YouTube: se aplican en la página oculta (no la abre). */
  ytSetEq(eq: EqSettings): Promise<void>
  /**
   * Estado del reproductor cada ~500 ms mientras haya al menos un suscriptor. Devuelve la
   * función para darse de baja (el sondeo se detiene cuando no queda nadie escuchando).
   */
  onYtState(cb: (s: YtPlayerState) => void): () => void
  /**
   * Muestra el reproductor como ventana de video propia (con marco, movible a otro monitor;
   * doble clic o F11 = pantalla completa). Lo crea si aún no existe. La música no se corta. No
   * toma el foco: el teclado sigue en la ventana principal.
   */
  /** Título del tema para la barra de la ventana de video. */
  ytSetVideoTitle(title: string): Promise<void>
  ytVideoShow(): Promise<void>
  /** Oculta la ventana de video (la música sigue). */
  ytVideoHide(): Promise<void>
  /** Avisa cuando la ventana de video se muestra u oculta (también si el usuario la cierra con la X). Devuelve la baja. */
  /** Clic simple en la ventana de video: alterna play/pausa. */
  onYtVideoClick(cb: () => void): () => void
  onYtVideoVisible(cb: (visible: boolean) => void): () => void

  // ---- YouTube: catálogo y cuenta (youtubei.js). Los rechazos traen un mensaje en español. ----
  /** Interpreta un link de YouTube / YouTube Music: una pista, una lista o ambas. */
  ytResolveLink(url: string): Promise<YtLinkTarget>
  /** Busca temas y playlists (anónimo; con sesión no cambia el resultado). */
  ytSearch(query: string): Promise<YtSearchResults>
  /** Playlists de la biblioteca del usuario (pide sesión). */
  ytUserPlaylists(): Promise<YtCollection[]>
  /** Agrega un video al final de una playlist propia en YouTube (pide sesión). Rechaza con un mensaje en español. */
  ytAddToPlaylist(playlistId: string, videoId: string): Promise<void>
  /** Da "Me gusta" al video en la cuenta de YouTube (necesita sesión). */
  ytLike(videoId: string): Promise<void>
  /** Temas de una playlist, álbum (`MPREb_…`) o mix. */
  ytCollectionTracks(id: string): Promise<YtTrack[]>
  /** Temas con "Me gusta" (pide sesión). */
  ytLikedTracks(): Promise<YtTrack[]>
  /** `loggedIn`: hay cookie de sesión (SAPISID). */
  ytAccountStatus(): Promise<{ loggedIn: boolean }>
  /** Abre el login de Google; resuelve al terminar o rechaza con "Inicio de sesión cancelado". */
  ytLogin(): Promise<void>
  /** Usa la sesión de un navegador: cookies como encabezado, cookies.txt o JSON. */
  ytImportCookies(text: string): Promise<void>
  ytLogout(): Promise<void>

  // ---- Descargas de YouTube (yt-dlp) ----
  /** Encola la descarga de un tema (una a la vez); devuelve el trabajo (el mismo si ya estaba activo). */
  dlStart(videoId: string, title: string, format: DownloadFormat): Promise<DownloadJob>
  dlCancel(id: string): Promise<void>
  /** Últimos 50 trabajos, más recientes primero. */
  dlList(): Promise<DownloadJob[]>
  dlClearFinished(): Promise<void>
  /** Cambios de estado/progreso de los trabajos. Devuelve la baja. */
  onDlChange(cb: (job: DownloadJob) => void): () => void
  dlGetDir(): Promise<string>
  /** Diálogo de carpeta; guarda la elegida en los ajustes. `null` si se cancela. */
  dlPickDir(): Promise<string | null>
  dlOpenDir(): Promise<void>
  /** Actualiza yt-dlp (`-U`); devuelve su salida. */
  dlUpdateTool(): Promise<string>

  // ---- Apps de escritorio (Spotify / Apple Music, SMTC) ----
  /** Orden de transporte a la app. Rechaza si el helper no está o la app no responde. */
  appSend(app: AppTarget, cmd: AppCommand): Promise<void>
  /** Salta a `positionMs` (>= 0) en la app. */
  appSeek(app: AppTarget, positionMs: number): Promise<void>
  appSessions(): Promise<AppSession[]>
  /** `false` si el helper no existe o se cayó demasiadas veces. */
  appAvailable(): Promise<boolean>
  /** Cambios en lo que suena en las apps. Devuelve la baja. */
  onAppChange(cb: (sessions: AppSession[]) => void): () => void

  // ---- Spotify: listas (PKCE con el Client ID del usuario) y entradas spotify-remote ----
  spotifyStatus(): Promise<SpotifyStatus>
  /** Guarda el Client ID ('' lo borra). Rechaza si no son 32 letras/números. Cambiarlo cierra la sesión. */
  spotifySetClientId(clientId: string): Promise<void>
  /** Abre el navegador para autorizar; resuelve al volver o rechaza con un mensaje en español. */
  spotifyLogin(): Promise<void>
  spotifyLogout(): Promise<void>
  spotifyPlaylists(): Promise<SpotifyPlaylist[]>
  /** Pistas (máx. 500) de una playlist o de `liked` (Canciones que te gustan). */
  spotifyTracks(playlistId: string): Promise<SpotifyTrack[]>
  /** Abre `spotify:track:<id>` en la app de escritorio. */
  spotifyPlay(trackId: string): Promise<void>

  // ---- Control remoto (Yakumo Deck) ----
  /** Órdenes del servidor de control remoto (lista cerrada, ver `shared/remote.ts`). Devuelve la baja. */
  onRemoteCommand(cb: (action: string) => void): () => void
  /** El renderer informa lo que suena; el proceso principal lo sirve en GET /state. */
  sendRemoteState(state: unknown): void
}

/** Estado del reproductor oculto de YouTube que se empuja al renderer (`yt:state`). */
export interface YtPlayerState {
  /** Video que reporta el reproductor (puede ser el anterior justo después de `ytLoad`). */
  videoId: string
  state: 'unstarted' | 'ended' | 'playing' | 'paused' | 'buffering' | 'cued' | 'error'
  positionMs: number
  durationMs: number
  /** Se está mostrando un anuncio en lugar del tema (el estado suele ser `unstarted`). */
  ad: boolean
  /**
   * El tema tiene video real. `false` para las pistas solo-audio de YouTube Music
   * (`videoDetails.musicVideoType === 'MUSIC_VIDEO_TYPE_ATV'`), mientras aún no hay datos del
   * video actual y en `error`. No cambia durante un anuncio.
   */
  hasVideo: boolean
  /** Motivo legible (en castellano cuando es posible) si `state === 'error'`. */
  error?: string
}

/** Pista de YouTube (resultado de búsqueda, lista o enlace). */
export interface YtTrack {
  id: string
  title: string
  artist: string
  durationMs: number
  album?: string
  artworkUrl?: string
}

/** Lista de YouTube: playlist, álbum o mix. */
export interface YtCollection {
  id: string
  name: string
  subtitle?: string
  artworkUrl?: string
  kind: 'playlist' | 'album' | 'mix'
}

export interface YtSearchResults {
  tracks: YtTrack[]
  playlists: YtCollection[]
}

/** Lo que resuelve un enlace pegado: una pista, una lista, o ambas. */
export type YtLinkTarget = { track?: YtTrack; collection?: YtCollection }
