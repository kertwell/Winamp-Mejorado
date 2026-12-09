/**
 * Interruptor VIDEO (Fase 4): decide cuándo debe estar a la vista la ventana de video de YouTube
 * y dibuja el botón que lo enciende/apaga.
 *
 * Tecla: Ctrl+Shift+V. No choca con Webamp (con Ctrl solo usa D, L, R y T; con Alt W, E, G; el
 * resto son letras/flechas/numpad sueltos, ver `bindHotkeys` en webamp.bundle.js), ni con las de
 * la app (Ctrl+K, Ctrl+/-/0, Ctrl+Shift+D, F11 de la ventana de video). En un campo de texto no
 * se usa: ahí Ctrl+Shift+V pega sin formato.
 */

export type VideoSource = 'yt' | 'other'

/** Lo que `youtubeMedia` informa del tema activo. */
export interface VideoSourceInfo {
  /** `yt`: suena (o está en pausa) un tema de YouTube; `other`: archivo local o Webamp detenido. */
  source: VideoSource
  /** El tema actual de YouTube tiene video propio (no es solo audio). */
  hasVideo: boolean
  playing: boolean
  /** `hasVideo` ya se midió en el tema actual (no es el valor heredado del anterior). */
  videoKnown?: boolean
  /** Id del video de YouTube actual (para avisar una sola vez por tema). */
  videoId?: string
}

/**
 * ¿Hay que avisar "Este tema no tiene video"? Con el interruptor encendido, un tema de YouTube
 * medido como solo audio y que no se avisó ya. Devuelve el id a recordar, o null.
 */
export function noVideoNoticeFor(videoMode: boolean, info: VideoSourceInfo, lastNoticed: string): string | null {
  if (!videoMode || info.source !== 'yt' || info.videoKnown !== true || info.hasVideo) return null
  const id = info.videoId ?? ''
  if (id === '' || id === lastNoticed) return null
  return id
}

export const VIDEO_KEY_LABEL = 'Ctrl+Shift+V'
export const VIDEO_DEBOUNCE_MS = 150

/**
 * ¿Debe verse la ventana de video? Solo con el interruptor encendido, un tema de YouTube activo y
 * con video. `playing` no decide: en pausa la ventana se queda (detener o pasar a un archivo
 * local llegan como `source: 'other'`).
 */
export function wantVideoWindow(params: { videoMode: boolean; source: VideoSource; hasVideo: boolean; playing: boolean }): boolean {
  return params.videoMode && params.source === 'yt' && params.hasVideo
}

/** Canal simple para pasar la información de `youtubeMedia` al interruptor (que puede crearse antes). */
export function createSourceFeed(): { push(info: VideoSourceInfo): void; subscribe(cb: (info: VideoSourceInfo) => void): () => void } {
  let last: VideoSourceInfo | undefined
  const listeners = new Set<(info: VideoSourceInfo) => void>()
  return {
    push(info) {
      last = info
      for (const cb of [...listeners]) cb(info)
    },
    subscribe(cb) {
      listeners.add(cb)
      if (last) cb(last)
      return () => listeners.delete(cb)
    }
  }
}

export interface VideoDriverDeps {
  show(): Promise<void>
  hide(): Promise<void>
  /** El usuario cerró la ventana con la X mientras se quería visible. */
  onClosedByUser(): void
  debounceMs?: number
}

/**
 * Convierte la decisión deseada en llamadas a mostrar/ocultar: solo cuando cambia (con un
 * anti-rebote corto, para no parpadear entre temas) y nunca repite. Distingue la X del usuario
 * del eco de nuestro propio ocultar (mientras hay una llamada en curso no se interpreta como X).
 */
export function createVideoDriver(deps: VideoDriverDeps): {
  want(visible: boolean): void
  visibilityChanged(visible: boolean): void
  dispose(): void
} {
  const delay = deps.debounceMs ?? VIDEO_DEBOUNCE_MS
  let applied = false // lo último que se mandó a la ventana
  let timer: ReturnType<typeof setTimeout> | undefined
  let inFlight = 0
  const run = (visible: boolean): void => {
    applied = visible
    inFlight++
    deps[visible ? 'show' : 'hide']().then(
      () => {
        inFlight--
      },
      (error: unknown) => {
        inFlight--
        console.error('No se pudo cambiar la ventana de video', error)
        // Lo pedido no se cumplió: se vuelve a lo contrario para que el siguiente cambio reintente.
        if (applied === visible) applied = !visible
      }
    )
  }
  return {
    want(visible) {
      clearTimeout(timer)
      timer = undefined
      if (visible === applied) return
      timer = setTimeout(() => {
        timer = undefined
        run(visible)
      }, delay)
    },
    visibilityChanged(visible) {
      if (visible || !applied || inFlight > 0) return
      applied = false
      clearTimeout(timer)
      timer = undefined
      deps.onClosedByUser()
    },
    dispose() {
      clearTimeout(timer)
      timer = undefined
    }
  }
}

export interface VideoToggleDeps {
  /** Valor guardado del interruptor. */
  initial: boolean
  save(on: boolean): void
  show(): Promise<void>
  hide(): Promise<void>
  onVisible(cb: (visible: boolean) => void): () => void
  feed: { subscribe(cb: (info: VideoSourceInfo) => void): () => void }
  /** Dónde poner el botón. */
  parent?: HTMLElement
  /** Aviso breve al usuario (p. ej. "Este tema no tiene video"). */
  notify?: (message: string) => void
  debounceMs?: number
}

const NO_SOURCE: VideoSourceInfo = { source: 'other', hasVideo: false, playing: false }

/** Tipos de `<input>` que no son de texto (ahí Ctrl+Shift+V no pega nada). */
const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit'])

/**
 * ¿El destino de la tecla es un campo de texto editable? Ahí Ctrl+Shift+V es "pegar como texto
 * sin formato" y no se toca.
 */
export function isEditableTarget(target: { tagName?: string; type?: string; isContentEditable?: boolean } | null): boolean {
  if (target == null) return false
  if (target.isContentEditable === true) return true
  const tag = (target.tagName ?? '').toUpperCase()
  if (tag === 'TEXTAREA') return true
  return tag === 'INPUT' && !NON_TEXT_INPUTS.has((target.type ?? 'text').toLowerCase())
}

/** Crea el botón VIDEO y la tecla; devuelve la función que lo deshace. */
export function installVideoToggle(deps: VideoToggleDeps): () => void {
  let videoMode = deps.initial
  let info = NO_SOURCE
  const button = document.createElement('button')
  button.id = 'video-button'
  button.type = 'button'
  button.textContent = 'VIDEO'

  const driver = createVideoDriver({
    show: deps.show,
    hide: deps.hide,
    debounceMs: deps.debounceMs,
    onClosedByUser: () => setMode(false)
  })
  let lastNoticed = ''
  const refresh = (): void => {
    const noticeId = noVideoNoticeFor(videoMode, info, lastNoticed)
    if (noticeId !== null) {
      lastNoticed = noticeId
      deps.notify?.('Este tema no tiene video (solo audio)')
    }
    button.setAttribute('aria-pressed', String(videoMode))
    button.classList.toggle('on', videoMode)
    button.title = `Ventana de video: ${videoMode ? 'activada' : 'desactivada'} (${VIDEO_KEY_LABEL})`
    driver.want(wantVideoWindow({ videoMode, ...info }))
  }
  function setMode(on: boolean): void {
    if (on === videoMode) return
    videoMode = on
    deps.save(on)
    refresh()
  }
  const toggle = (): void => setMode(!videoMode)

  button.addEventListener('click', toggle)
  const onKey = (event: KeyboardEvent): void => {
    if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey || event.key.toLowerCase() !== 'v') return
    if (isEditableTarget(event.target as HTMLInputElement | null)) return
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) toggle()
  }
  window.addEventListener('keydown', onKey, true)
  const offFeed = deps.feed.subscribe((next) => {
    info = next
    refresh()
  })
  const offVisible = deps.onVisible((visible) => driver.visibilityChanged(visible))
  ;(deps.parent ?? document.body).append(button)
  refresh()

  return () => {
    window.removeEventListener('keydown', onKey, true)
    offFeed()
    offVisible()
    driver.dispose()
    button.remove()
  }
}
