import { spotifyIdFromUrl } from '@shared/spotify'

/**
 * Entradas `spotify://<id>` (origen `spotify-remote`) en la `Media` de Webamp.
 *
 * Sin Premium no se puede reproducir Spotify dentro de la app: reproducir una entrada = abrir
 * `spotify:track:<id>` en la app de escritorio (lo hace el proceso principal tras validar el id).
 * El audio de Webamp nunca carga esa URL: se detiene lo que sonara (local o YouTube) y Webamp
 * queda en STOP para no solapar sonidos. Se instala DESPUÉS de `installYouTubeMedia`, envolviendo
 * sus métodos (mismo mecanismo: reemplazar métodos de la instancia, que el middleware busca en
 * cada acción).
 *
 * - Doble clic / Play sobre la entrada (`loadFromUrl(url, true)` o `play()`): abre Spotify.
 * - `loadFromUrl(url, false)` (Siguiente/Anterior con Webamp parado): solo la deja seleccionada.
 * - Si Webamp avanza solo a una entrada de Spotify al terminar un tema, también la abre y se para
 *   (la lista no sigue: lo que suena ya está en la app de Spotify).
 */

type MediaMethods = {
  loadFromUrl(url: string, autoPlay: boolean): Promise<void>
  play(): Promise<void>
  pause(): void
  stop(): void
  seekToPercentComplete(percent: number): void
  timeElapsed(): number
  duration(): number
}

export interface SpotifyMediaDeps {
  /** Abre el tema en la app de escritorio (IPC `spotify:play`). */
  play(id: string): Promise<void>
  notify(text: string): void
  /** Ejecuta fuera del despacho en curso del middleware (por defecto `setTimeout(fn, 0)`). */
  defer?: (fn: () => void) => void
  /**
   * Silencia el origen anterior al pasar a una entrada de Spotify. En la app: `leave()` de la
   * envoltura de YouTube (corta suscripción, vigilantes y muestras tardías, y para el audio
   * nativo). Sin ella se usa el `stop()` envuelto, que con YouTube activo lo deja "detenido" pero
   * aún como origen.
   */
  silence?: () => void
}

type Patched = keyof MediaMethods

export function installSpotifyMedia(webamp: { media: unknown; stop(): void }, deps: SpotifyMediaDeps): () => void {
  const media = webamp.media as MediaMethods
  const defer = deps.defer ?? ((fn) => void setTimeout(fn, 0))
  const previous: MediaMethods = {
    loadFromUrl: media.loadFromUrl,
    play: media.play,
    pause: media.pause,
    stop: media.stop,
    seekToPercentComplete: media.seekToPercentComplete,
    timeElapsed: media.timeElapsed,
    duration: media.duration
  }
  /** Entrada de Spotify cargada (id; '' si la URL era inválida); null = audio de siempre. */
  let active: string | null = null
  let token = 0

  /** Abre el tema en Spotify y deja Webamp en STOP. */
  const open = (id: string): void => {
    const mine = ++token
    deps.play(id).catch((error: unknown) => {
      deps.notify(`No se pudo abrir en Spotify: ${error instanceof Error ? error.message : String(error)}`)
    })
    defer(() => {
      if (mine === token && active === id) webamp.stop()
    })
  }

  const patched: MediaMethods = {
    async loadFromUrl(url, autoPlay) {
      if (!url.startsWith('spotify:')) {
        active = null
        token++
        return previous.loadFromUrl.call(media, url, autoPlay)
      }
      // Silencia lo que sonara (audio nativo o YouTube) sin cargar la URL en el audio de Webamp.
      if (deps.silence) deps.silence()
      else previous.stop.call(media)
      const id = spotifyIdFromUrl(url)
      active = id ?? ''
      token++
      if (id === null) {
        deps.notify('Entrada de Spotify no válida')
        return
      }
      if (autoPlay) open(id)
    },
    async play() {
      if (active === null) return previous.play.call(media)
      if (active !== '') open(active)
    },
    pause() {
      if (active === null) previous.pause.call(media)
    },
    stop() {
      previous.stop.call(media)
    },
    seekToPercentComplete(percent) {
      if (active === null) previous.seekToPercentComplete.call(media, percent)
    },
    timeElapsed() {
      return active === null ? previous.timeElapsed.call(media) : 0
    },
    duration() {
      return active === null ? previous.duration.call(media) : 0
    }
  }
  Object.assign(media, patched)
  return () => {
    token++
    for (const key of Object.keys(previous) as Patched[]) (media as Record<Patched, unknown>)[key] = previous[key]
  }
}
