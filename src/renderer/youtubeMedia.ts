import type Webamp from 'webamp'
import type { YtPlayerState } from '@shared/types'
import { videoIdFromYtUrl } from '@shared/youtube'
import type { VideoSourceInfo } from './videoToggle'

/**
 * Enrutado de `yt://<videoId>` al reproductor oculto de YouTube Music.
 *
 * Cómo funciona la `Media` de Webamp 2.3.1 (ver `node_modules/webamp/built/webamp.bundle.js`):
 * - `new Webamp()` crea `this.media = new Media()` y se la pasa a `mediaMiddleware`, que en ese
 *   mismo momento registra sus oyentes con `media.on('timeupdate' | 'ended' | 'playing' |
 *   'waiting' | 'stopWaiting' | 'fileLoaded')` y luego, por cada acción (`PLAY`, `PAUSE`, `STOP`,
 *   `SET_VOLUME`, `SEEK_TO_PERCENT_COMPLETE`, `PLAY_TRACK`/`BUFFER_TRACK` → `loadFromUrl`), llama a
 *   `media.<método>()` buscándolo en el objeto en ese momento. Por eso basta con reemplazar los
 *   métodos de la instancia: el middleware usa los nuevos sin tocar nada más.
 * - Los oyentes viven en `media._emitter` (un `Emitter` con `on/trigger`); la `Media` real emite
 *   con `this._emitter.trigger(...)`. No hay otra forma pública de disparar eventos, así que se
 *   usa ese emisor: con el `trigger` original para los eventos de YouTube y con un `trigger`
 *   envuelto que descarta los eventos del audio nativo mientras YouTube es el origen activo (un
 *   `play()` nativo que resuelve tarde, un `durationchange` tardío o el `timeupdate` de
 *   `stop()` no deben llegar a Webamp mientras suena YouTube).
 * - `__customMediaClass` no sirve para conservar el audio nativo: la clase `Media` no se exporta,
 *   así que una clase propia no podría crear una `Media` real por dentro (habría que reimplementar
 *   el grafo de Web Audio con EQ, preamp, balance y analizador).
 *
 * Límites: el audio de YouTube sale de otra ventana, fuera del grafo de Web Audio de Webamp, así
 * que el balance y el visualizador no le afectan (el visualizador se queda quieto con YouTube; el
 * video, si lo hay, se ve en su propia ventana —interruptor VIDEO, Fase 4—). El volumen sí: se pasa
 * a `ytSetVolume`. El ecualizador y el preamp también, pero por otra vía: `youtubeEq.ts` monta un
 * grafo equivalente dentro de la página de YouTube (ver `@shared/equalizer`).
 */

export type YtAction = 'none' | 'ended' | 'error'

/**
 * Qué hacer con una muestra del reproductor de YouTube, dada la anterior del mismo video:
 * `ended` solo en la transición a `ended` (no en cada muestreo, ni sin muestra previa, que puede
 * ser una muestra vieja justo después de cargar, ni cuando lo que termina es un anuncio);
 * `error` una sola vez al entrar en error.
 */
export function nextAction(prev: YtPlayerState | null, cur: YtPlayerState): YtAction {
  const before = prev != null && prev.videoId === cur.videoId ? prev : null
  if (cur.state === 'error') return before?.state === 'error' ? 'none' : 'error'
  if (cur.state === 'ended' && !cur.ad && before != null && before.state !== 'ended' && before.state !== 'error') {
    return 'ended'
  }
  return 'none'
}

/**
 * El reproductor oculto suena con otro video que el cargado (autoplay/automix de YouTube Music al
 * terminar el tema): solo cuenta si ya se vio una muestra del video propio, porque las primeras
 * muestras tras `ytLoad` pueden traer todavía el video anterior.
 */
export function isForeignPlayback(loadedId: string, last: YtPlayerState | null, cur: YtPlayerState): boolean {
  return cur.videoId !== loadedId && cur.state === 'playing' && last != null && last.videoId === loadedId
}

/** Margen del final del tema para dar por terminado un tema que YouTube Music relevó sin pasar por `ended`. */
export const END_GRACE_MS = 4000

/**
 * YouTube Music, al acabar el tema, salta solo al siguiente (autoplay/automix) y el sondeo (~500 ms)
 * puede no ver nunca el estado `ended`: la muestra siguiente ya trae otro video. Si la última
 * muestra del video propio estaba sonando a menos de `END_GRACE_MS` del final y ahora suena otro
 * video, el tema terminó de verdad (no fue un salto manual a mitad de tema).
 */
export function endedByHandoff(loadedId: string, last: YtPlayerState | null, cur: YtPlayerState): boolean {
  if (last == null || last.videoId !== loadedId || cur.videoId === loadedId || cur.videoId === '') return false
  if (last.ad || last.state === 'error' || last.durationMs <= 0) return false
  return last.durationMs - last.positionMs <= END_GRACE_MS
}

/**
 * Lo que se informa al interruptor VIDEO: YouTube detenido (`halted`: STOP del usuario, o fin de la
 * lista / Siguiente en el último tema) cuenta como `other`, así la ventana de video se oculta.
 */
export function sourceInfo(s: {
  youtube: boolean
  halted: boolean
  hasVideo: boolean
  playing: boolean
  videoKnown?: boolean
  videoId?: string
}): VideoSourceInfo {
  return {
    source: s.youtube && !s.halted ? 'yt' : 'other',
    hasVideo: s.youtube && s.hasVideo,
    playing: s.playing,
    videoKnown: s.youtube && s.videoKnown === true,
    videoId: s.videoId ?? ''
  }
}

/**
 * Webamp se detuvo sin llamar a `media.stop()`: su acción `IS_STOPPED` (Siguiente/Anterior sin
 * tema al que ir, o fin de la lista) solo pone `status: 'ENDED'` en el store. Con YouTube sonando
 * hay que detenerlo a mano (si no, sigue sonando y con video mientras Webamp muestra STOP).
 * `ENDED` solo lo pone `IS_STOPPED` (webamp.bundle.js 2.3.1).
 */
export function stoppedByWebamp(prev: string, status: string, s: { youtube: boolean; halted: boolean }): boolean {
  return prev !== 'ENDED' && status === 'ENDED' && s.youtube && !s.halted
}

/** Sin muestras del reproductor durante este tiempo mientras suena = se cortó (página caída o colgada). */
export const STALL_MS = 5000

/**
 * Vigilante de cortes: sonando (y aceptando muestras) sin ninguna muestra nueva en `limit` ms. Al
 * sonar la posición cambia en cada sondeo (~500 ms), así que el silencio no es normal; en pausa,
 * buffering o anuncio `playing` es falso y no aplica (ahí las muestras pueden repetirse y el
 * proceso principal no reenvía las idénticas).
 */
export function isStalled(s: { playing: boolean; accepting: boolean; lastSampleAt: number }, now: number, limit = STALL_MS): boolean {
  return s.playing && s.accepting && now - s.lastSampleAt > limit
}

/** Fallos seguidos que se saltan solos; el siguiente fallo detiene Webamp (sin bucles). */
export const MAX_AUTO_SKIPS = 3
/** Un error se confirma si en este tiempo no llega una muestra sin error (overlay viejo de YouTube). */
const ERROR_CONFIRM_MS = 1200
/** Si tras cargar no hay ni anuncio ni reproducción en este tiempo, se da por fallido. */
const LOAD_WATCHDOG_MS = 25_000
const CLOCK_MS = 250
const VOLUME_DEBOUNCE_MS = 60

type Emit = (event: string, ...args: unknown[]) => void
interface MediaInternals {
  _emitter?: { trigger: Emit }
}
type Patched = 'loadFromUrl' | 'play' | 'pause' | 'stop' | 'seekToPercentComplete' | 'timeElapsed' | 'duration' | 'setVolume'

const logError = (what: string) => (error: unknown) => console.error(what, error)

/**
 * Envuelve `webamp.media` para que las entradas `yt://` suenen en la ventana oculta de YouTube y
 * todo lo demás siga por el audio nativo de Webamp (EQ y visualizador intactos). Nunca suenan los
 * dos a la vez: cargar uno detiene el otro. Devuelve la función que deshace la envoltura, con
 * `leave()`: deja YouTube como origen del todo (sin suscripción, vigilantes ni muestras tardías) y
 * para el audio nativo; lo usa otro origen (Spotify) que no pasa por `loadFromUrl` de aquí.
 */
export type YouTubeMediaHandle = (() => void) & { leave(): void }

export function installYouTubeMedia(
  webamp: Webamp,
  notify: (text: string) => void,
  onSource?: (info: VideoSourceInfo) => void
): YouTubeMediaHandle {
  const media = webamp.media
  const emitter = (media as unknown as MediaInternals)._emitter
  if (emitter == null || typeof emitter.trigger !== 'function') {
    throw new Error('Esta versión de Webamp no expone el emisor de su Media: YouTube no puede integrarse')
  }
  const emit: Emit = emitter.trigger.bind(emitter)
  const original = {
    loadFromUrl: media.loadFromUrl.bind(media),
    play: media.play.bind(media),
    pause: media.pause.bind(media),
    stop: media.stop.bind(media),
    seekToPercentComplete: media.seekToPercentComplete.bind(media),
    timeElapsed: media.timeElapsed.bind(media),
    duration: media.duration.bind(media),
    setVolume: media.setVolume.bind(media)
  }

  // ---- Estado ----------------------------------------------------------------
  let youtube = false // origen activo: YouTube (true) o el audio nativo de Webamp
  let videoId = ''
  let title = ''
  let token = 0 // cambia con cada carga: descarta respuestas y muestras de cargas anteriores
  let accepting = false // las muestras cuentan solo cuando `ytLoad` ya resolvió
  let failed = false // el tema actual falló: Play lo vuelve a cargar (reintento del usuario)
  let started = false // ya sonó/quedó listo: el vigilante de arranque deja de aplicar
  let foreignStopped = false // ya se detuvo un video ajeno en esta carga
  let currentUrl = ''
  let wantPlaying = false // intención del usuario (play/pausa/stop) para el video actual
  let last: YtPlayerState | null = null
  let positionMs = 0
  let durationMs = 0
  let playing = false
  let waiting = false
  let updatedAt = performance.now()
  let lastSampleAt = performance.now() // última muestra del video propio (vigilante de cortes)
  let failures = 0
  let unsubscribe: (() => void) | undefined
  // Para el interruptor VIDEO: origen activo (YouTube detenido por el usuario cuenta como 'other'),
  // si el tema propio tiene video y si suena. Solo se avisa cuando algo cambia.
  let halted = false // Webamp en STOP con YouTube como origen
  let hasVideo = false
  // `hasVideo` solo es fiable tras la primera muestra del tema actual (hasta entonces se conserva el
  // del anterior para no parpadear): el aviso "sin video" espera a `videoKnown`.
  let videoKnown = false
  let publishedKey = ''
  const publish = (): void => {
    const info = sourceInfo({ youtube, halted, hasVideo, playing, videoKnown, videoId })
    const key = `${info.source}|${info.hasVideo}|${info.playing}|${info.videoKnown}|${info.videoId}`
    if (key === publishedKey) return
    publishedKey = key
    onSource?.(info)
  }
  let errorTimer: ReturnType<typeof setTimeout> | undefined
  let watchdog: ReturnType<typeof setTimeout> | undefined
  let volumeTimer: ReturnType<typeof setTimeout> | undefined
  const clock = setInterval(() => {
    if (!youtube) return
    if (isStalled({ playing, accepting, lastSampleAt }, performance.now())) {
      // Se cortó a mitad del tema: se detiene (sin saltar) y Play lo vuelve a cargar.
      fail('YouTube dejó de responder. Pulsa Play para reintentar', false)
      return
    }
    if (playing) emit('timeupdate')
  }, CLOCK_MS)

  // Mientras suena YouTube, los eventos del audio nativo no llegan a Webamp.
  emitter.trigger = (event, ...args) => {
    if (youtube) return
    if (event === 'playing') failures = 0
    emit(event, ...args)
  }

  const setWaiting = (value: boolean): void => {
    if (waiting === value) return
    waiting = value
    emit(value ? 'waiting' : 'stopWaiting')
  }
  const clearTimers = (): void => {
    clearTimeout(errorTimer)
    clearTimeout(watchdog)
    errorTimer = watchdog = undefined
  }
  /** Vigila solo el arranque: un corte de red a mitad del tema no se da por fallido. */
  const armWatchdog = (): void => {
    clearTimeout(watchdog)
    if (started) return
    const mine = token
    watchdog = setTimeout(() => {
      if (mine === token && youtube) fail('YouTube no respondió')
    }, LOAD_WATCHDOG_MS)
  }
  const currentTitle = (): string => {
    const id = webamp.store.getState().playlist.currentTrack
    const track = webamp.getPlaylistTracks().find((t) => t.id === id)
    return track?.title || track?.defaultName || videoId || 'tema de YouTube'
  }

  /** Deja YouTube como origen y lo silencia; el audio nativo vuelve a avisar a Webamp. */
  const leaveYouTube = (): void => {
    if (!youtube) return
    token++
    youtube = false
    accepting = false
    wantPlaying = playing = false
    hasVideo = halted = videoKnown = false
    clearTimers()
    setWaiting(false)
    unsubscribe?.()
    unsubscribe = undefined
    publish()
    void window.api.ytStop().catch(logError('No se pudo detener YouTube'))
  }

  /**
   * El tema no se puede reproducir. No se finge que terminó: se avisa y, si se estaba
   * reproduciendo, se salta al siguiente hasta `MAX_AUTO_SKIPS` fallos seguidos; el siguiente
   * fallo detiene Webamp, así una lista de temas rotos (o con repetición) no entra en bucle.
   * Con `allowSkip = false` siempre se detiene (corte a mitad del tema).
   */
  const fail = (reason: string, allowSkip = true): void => {
    if (!youtube) return
    const mine = ++token // ignora todo lo que llegue de este video a partir de ahora
    accepting = false
    failed = true
    clearTimers()
    setWaiting(false)
    playing = false
    hasVideo = false
    videoKnown = false
    publish()
    notify(`No se pudo reproducir "${title}": ${reason}`)
    const skip = allowSkip && wantPlaying && ++failures <= MAX_AUTO_SKIPS
    wantPlaying = false
    // Fuera del despacho en curso del middleware (la falla puede llegar dentro de loadFromUrl).
    setTimeout(() => {
      if (mine !== token || !youtube) return
      if (skip) {
        // `next()` de Webamp solo reproduce el siguiente si el estado es PLAYING (si no, lo
        // deja cargado y parado): tras un doble clic el estado aún es STOPPED.
        if (webamp.getMediaStatus() !== 'PLAYING') webamp.store.dispatch({ type: 'IS_PLAYING' })
        webamp.nextTrack()
      } else {
        failures = 0
        webamp.stop()
      }
    }, 0)
  }

  /** El tema propio terminó: Webamp avanza (siguiente, aleatorio o repetir lista según sus botones). */
  const finishTrack = (): void => {
    playing = wantPlaying = false
    positionMs = durationMs
    accepting = false // ya no cuentan las muestras de este video (ni las del relevo de YouTube Music)
    // Al final de la lista (o Siguiente en el último) Webamp pasa a STOP sin llamar a
    // `media.stop()`: se marca detenido aquí para que la ventana de video se oculte. Si Webamp
    // sigue con otro tema de YouTube, `loadYouTube` lo desmarca en la misma tarea (el anti-rebote
    // del interruptor evita el parpadeo entre dos temas con video).
    halted = true
    publish()
    const mine = token
    emit('ended') // Webamp avanza al siguiente (o se detiene al final de la lista)
    // Nada siguió (fin de la lista): se detiene para que el autoplay de YouTube Music no suene
    // con Webamp parado. Si siguió otro tema, su carga ya cambió el token.
    if (mine === token && youtube) void window.api.ytStop().catch(logError('No se pudo detener YouTube'))
  }

  const onState = (cur: YtPlayerState): void => {
    if (!youtube || !accepting) return
    if (cur.videoId !== videoId) {
      // YouTube Music siguió solo con otro tema. Si el nuestro estaba por terminar, terminó: se
      // avanza como con `ended`. Si no, se calla el video ajeno (p. ej. tras el último de la lista).
      if (endedByHandoff(videoId, last, cur)) {
        finishTrack()
        return
      }
      if (!foreignStopped && isForeignPlayback(videoId, last, cur)) {
        foreignStopped = true
        void window.api.ytStop().catch(logError('No se pudo detener YouTube'))
      }
      return
    }
    lastSampleAt = performance.now()
    const action = nextAction(last, cur)
    last = cur
    hasVideo = cur.state !== 'error' && cur.hasVideo
    videoKnown = cur.state !== 'error'
    if (cur.state === 'error') {
      if (action === 'error') {
        const mine = token
        const reason = cur.error || 'error desconocido'
        clearTimeout(errorTimer)
        errorTimer = setTimeout(() => {
          if (mine === token) fail(reason)
        }, ERROR_CONFIRM_MS)
      }
      return
    }
    clearTimeout(errorTimer) // una muestra sin error descarta un error sin confirmar
    if (cur.ad || cur.state !== 'unstarted') armWatchdog()
    if (!cur.ad && (cur.state === 'playing' || cur.state === 'paused' || cur.state === 'cued' || cur.state === 'ended')) {
      started = true
      clearTimeout(watchdog)
    }

    // Durante un anuncio la duración es la del anuncio: no se informa ni se usa para saltar.
    if (!cur.ad && cur.durationMs > 0 && Math.abs(cur.durationMs - durationMs) > 1000) {
      durationMs = cur.durationMs
      emit('fileLoaded') // SET_MEDIA con la duración real
    }
    // Durante un anuncio el reloj se queda en 0 y Webamp muestra "trabajando".
    positionMs = cur.ad ? 0 : cur.positionMs
    updatedAt = performance.now()
    setWaiting(cur.ad || cur.state === 'buffering' || cur.state === 'unstarted')
    const nowPlaying = cur.state === 'playing' && !cur.ad
    if (nowPlaying && !playing) {
      failures = 0
      // Una muestra "playing" que llega justo después de pausar no vuelve a poner PLAYING.
      if (wantPlaying) emit('playing')
    }
    playing = nowPlaying && wantPlaying
    publish()
    emit('timeupdate')
    if (action === 'ended') finishTrack()
  }

  const loadYouTube = (url: string, autoPlay: boolean): void => {
    if (!youtube) {
      youtube = true
      original.stop() // silencia el audio nativo (sus eventos ya no llegan a Webamp)
    }
    const mine = ++token
    clearTimers()
    currentUrl = url
    failed = started = foreignStopped = false
    halted = false // hasVideo se conserva hasta la primera muestra del tema nuevo: sin parpadeo entre temas con video
    videoKnown = false
    videoId = videoIdFromYtUrl(url) ?? ''
    title = currentTitle()
    // La ventana de video muestra el título del tema en su barra (no es crítico si falla).
    void window.api.ytSetVideoTitle(title).catch(() => undefined)
    accepting = false
    wantPlaying = autoPlay
    lastSampleAt = performance.now()
    last = null
    playing = false
    positionMs = 0
    durationMs = 0
    waiting = false
    publish()
    setWaiting(true)
    emit('timeupdate')
    if (videoId === '') {
      fail('enlace de YouTube no válido')
      return
    }
    unsubscribe ??= window.api.onYtState(onState)
    window.api.ytLoad(videoId, autoPlay).then(
      () => {
        if (mine !== token) {
          // Se cambió a un archivo local mientras YouTube cargaba: el `ytStop` pudo llegar antes
          // que la carga, así que se repite para que no suenen los dos.
          if (!youtube) void window.api.ytStop().catch(logError('No se pudo detener YouTube'))
          return
        }
        accepting = true
        armWatchdog()
        // Pausa o stop mientras cargaba con autoPlay: la carga ya arrancó el video.
        if (autoPlay && !wantPlaying) {
          const halt = webamp.getMediaStatus() === 'PAUSED' ? window.api.ytPause() : window.api.ytStop()
          void halt.catch(logError('No se pudo detener YouTube'))
        }
      },
      (error: unknown) => {
        if (mine === token) fail(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))
      }
    )
  }

  // ---- Métodos de la Media que usa el middleware de Webamp --------------------
  const patched: Pick<typeof media, Patched> = {
    async loadFromUrl(url, autoPlay) {
      if (url.startsWith('yt:')) return loadYouTube(url, autoPlay)
      leaveYouTube()
      return original.loadFromUrl(url, autoPlay)
    },
    async play() {
      if (!youtube) return original.play()
      if (failed) {
        // Play tras un fallo (o tras un falso positivo del vigilante): se reintenta desde cero.
        failures = 0
        loadYouTube(currentUrl, true)
        return
      }
      wantPlaying = true
      halted = false
      publish()
      updatedAt = lastSampleAt = performance.now()
      await window.api.ytPlay().catch(logError('No se pudo reanudar YouTube'))
    },
    pause() {
      if (!youtube) return original.pause()
      wantPlaying = false
      positionMs = patched.timeElapsed() * 1000
      playing = false
      publish()
      void window.api.ytPause().catch(logError('No se pudo pausar YouTube'))
    },
    stop() {
      if (!youtube) return original.stop()
      wantPlaying = playing = false
      halted = true
      publish()
      positionMs = 0
      setWaiting(false)
      emit('timeupdate')
      void window.api.ytStop().catch(logError('No se pudo detener YouTube'))
    },
    seekToPercentComplete(percent) {
      if (!youtube) return original.seekToPercentComplete(percent)
      if (durationMs <= 0) return
      positionMs = Math.min(Math.max(percent, 0), 100) / 100 * durationMs
      updatedAt = performance.now()
      emit('timeupdate')
      void window.api.ytSeek(positionMs).catch(logError('No se pudo saltar en YouTube'))
    },
    timeElapsed() {
      if (!youtube) return original.timeElapsed()
      const drift = playing ? performance.now() - updatedAt : 0
      return Math.min(positionMs + drift, durationMs || Infinity) / 1000
    },
    duration() {
      if (!youtube) return original.duration()
      return durationMs / 1000
    },
    setVolume(volume) {
      // El nativo siempre queda al día (al volver a un archivo local suena con el volumen actual).
      original.setVolume(volume)
      clearTimeout(volumeTimer)
      volumeTimer = setTimeout(() => {
        void window.api.ytSetVolume(Math.min(Math.max(volume / 100, 0), 1)).catch(logError('No se pudo cambiar el volumen de YouTube'))
      }, VOLUME_DEBOUNCE_MS)
    }
  }
  Object.assign(media, patched)
  // El middleware fijó el volumen inicial antes de esta envoltura: se copia a YouTube.
  patched.setVolume(webamp.store.getState().media.volume)

  // Siguiente en el último tema (sin repetir): Webamp pasa a STOP sin avisar a la Media.
  let webampStatus: string = webamp.store.getState().media.status
  const offStore = webamp.store.subscribe(() => {
    const status: string = webamp.store.getState().media.status
    const prev = webampStatus
    webampStatus = status
    if (stoppedByWebamp(prev, status, { youtube, halted })) patched.stop()
  })

  const uninstall = (): void => {
    offStore()
    leaveYouTube()
    publishedKey = ''
    youtube = false
    publish()
    clearInterval(clock)
    clearTimeout(volumeTimer)
    for (const key of Object.keys(patched) as Patched[]) delete (media as Partial<Record<Patched, unknown>>)[key]
    delete (emitter as { trigger?: Emit }).trigger
  }
  return Object.assign(uninstall, {
    leave(): void {
      leaveYouTube()
      failed = false
      original.stop()
    }
  })
}
