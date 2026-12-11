import type Webamp from 'webamp'
import type { DownloadFormat, DownloadJob } from '@shared/download'
import { videoIdFromYtUrl } from '@shared/youtube'

/**
 * Botón de descarga por tema `yt://` de la lista de Webamp 2.3.1.
 *
 * DOM de la lista (verificado en webamp.bundle.js): `.playlist-tracks` contiene
 * `.playlist-track-titles` y `.playlist-track-durations`; cada fila es un `div.track-cell` cuyo
 * primer hijo es `<span>{número}. {título}</span>` (el número va relleno con espacios duros). React
 * es dueño de esos nodos y los vuelve a pintar al desplazar o reordenar, así que el observador
 * recorre las filas en cada cambio y es idempotente: añade, actualiza o quita el botón según el
 * tema que corresponda hoy a esa fila.
 */

/** Índice 0-based de la fila a partir de su texto (`"  12. título"`, con espacios duros); null si no hay prefijo. */
export function rowIndexFromText(text: string): number | null {
  const m = /^[\s ]*(\d+)\./.exec(text)
  if (!m) return null
  const n = Number(m[1])
  return n >= 1 ? n - 1 : null
}

export interface ButtonLabel {
  text: string
  title: string
  state: 'idle' | 'busy' | 'done' | 'error'
}

/** Texto, ayuda y estado visual del botón según el último trabajo del tema. */
export function buttonLabel(job: DownloadJob | undefined): ButtonLabel {
  if (!job || job.status === 'cancelled') return { text: '↓', title: 'Descargar (mp3 / mp4)', state: 'idle' }
  switch (job.status) {
    case 'downloading':
      return { text: `${Math.round(job.percent)}%`, title: `Descargando ${job.format.toUpperCase()}…`, state: 'busy' }
    case 'done':
      return { text: '✓', title: `Descargado (${job.format.toUpperCase()}). Clic para descargar otra vez`, state: 'done' }
    case 'error':
      return { text: '!', title: job.error ?? 'La descarga falló', state: 'error' }
    default:
      return { text: '…', title: 'En cola o preparando…', state: 'busy' }
  }
}

/** ¿Alguna fila visible tiene número? Si no, no hace falta consultar la lista de pistas de Webamp. */
export function needsTracks(indexes: ReadonlyArray<number | null>): boolean {
  return indexes.some((i) => i != null)
}

/** Separación mínima entre recorridos de la lista (agrupa ráfagas de cambios y de porcentajes). */
export const SCAN_THROTTLE_MS = 150

export const ADD_TO_PLAYLIST_LABEL = 'A lista de YouTube…'
export const LIKE_LABEL = 'Me gusta'
export const ADD_BUTTON_TITLE = 'Agregar: Me gusta o una lista de YouTube'

export type MenuKind = 'download' | 'add'
export type MenuAction = 'mp3' | 'mp4' | 'like' | 'playlist'
export interface MenuItem {
  action: MenuAction
  label: string
}

/**
 * Elementos de cada menú: ↓ solo descarga (MP3 / MP4); + ofrece "Me gusta" y "A lista de YouTube…"
 * (cada uno solo si hay manejador para él).
 */
export function menuItems(kind: MenuKind, available: { like: boolean; playlist: boolean } = { like: true, playlist: true }): MenuItem[] {
  if (kind === 'download') return [{ action: 'mp3', label: 'MP3' }, { action: 'mp4', label: 'MP4' }]
  const items: MenuItem[] = []
  if (available.like) items.push({ action: 'like', label: LIKE_LABEL })
  if (available.playlist) items.push({ action: 'playlist', label: ADD_TO_PLAYLIST_LABEL })
  return items
}

const TITLES_SELECTOR = '.playlist-track-titles'

export const REMOVE_BUTTON_TITLE = 'Quitar de la lista'

const isOwnNode = (n: Node): boolean => n instanceof HTMLElement && n.classList.contains('dl-btn')
/** Cambios dentro de un botón nuestro (p. ej. el texto del %). */
const insideOwnButton = (n: Node): boolean => (n instanceof HTMLElement ? n : n.parentElement)?.closest('.dl-btn') != null

export function installDownloadButtons(
  webamp: Webamp,
  onChoose: (videoId: string, title: string, format: DownloadFormat) => void,
  onAddToPlaylist: ((videoId: string, title: string) => void) | undefined,
  onLike: ((videoId: string, title: string) => void) | undefined,
  api: Pick<Window['api'], 'dlList' | 'onDlChange'> = window.api
): (() => void) & { forgetFinished(): void } {
  /** Último trabajo recibido por videoId (cualquier formato). */
  const latest = new Map<string, DownloadJob>()
  let menu: HTMLDivElement | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastScan = 0
  let menuReturnFocus: HTMLElement | null = null

  const closeMenu = (): void => {
    if (!menu) return
    const hadFocus = menu.contains(document.activeElement)
    menu.remove()
    menu = undefined
    if (hadFocus && menuReturnFocus?.isConnected) menuReturnFocus.focus()
    menuReturnFocus = null
  }
  const openMenu = (button: HTMLElement, kind: MenuKind, videoId: string, title: string): void => {
    closeMenu()
    menuReturnFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
    const box = document.createElement('div')
    box.className = 'dl-menu'
    const rect = button.getBoundingClientRect()
    for (const { action, label } of menuItems(kind, { like: !!onLike, playlist: !!onAddToPlaylist })) {
      const item = document.createElement('button')
      item.type = 'button'
      item.textContent = label
      item.addEventListener('mousedown', (e) => e.stopPropagation())
      item.addEventListener('click', (e) => {
        e.stopPropagation()
        closeMenu()
        if (action === 'mp3' || action === 'mp4') onChoose(videoId, title, action)
        else if (action === 'like') onLike?.(videoId, title)
        else onAddToPlaylist?.(videoId, title)
      })
      box.append(item)
    }
    document.body.append(box)
    const width = box.offsetWidth
    box.style.left = `${Math.max(2, Math.min(rect.right - width, window.innerWidth - width - 2))}px`
    box.style.top = `${Math.max(2, Math.min(rect.bottom + 2, window.innerHeight - box.offsetHeight - 2))}px`
    menu = box
    box.querySelector('button')?.focus()
  }

  const paint = (button: HTMLElement, videoId: string): void => {
    const label = buttonLabel(latest.get(videoId))
    if (button.textContent !== label.text) button.textContent = label.text
    if (button.title !== label.title) button.title = label.title
    if (button.dataset['state'] !== label.state) button.dataset['state'] = label.state
  }

  const makeButton = (kind: MenuKind): HTMLButtonElement => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = kind === 'add' ? 'dl-btn add-btn' : 'dl-btn'
    if (kind === 'add') {
      button.textContent = '+'
      button.title = ADD_BUTTON_TITLE
    }
    // Que Webamp no seleccione ni reproduzca la fila por culpa del botón.
    const stop = (e: Event): void => e.stopPropagation()
    button.addEventListener('mousedown', stop)
    button.addEventListener('dblclick', stop)
    button.addEventListener('click', (e) => {
      e.stopPropagation()
      const videoId = button.dataset['videoId']
      if (videoId) openMenu(button, kind, videoId, button.dataset['title'] ?? videoId)
    })
    return button
  }

  /** Quita la pista de la lista; si era la actual se detiene antes (si no, seguiría sonando sin pista). */
  const removeTrack = (trackId: number): void => {
    const state = webamp.store.getState() as { playlist?: { currentTrack?: number | null } }
    if (state.playlist?.currentTrack === trackId) webamp.stop()
    webamp.store.dispatch({ type: 'REMOVE_TRACKS', ids: [trackId] } as never)
  }

  const makeRemoveButton = (): HTMLButtonElement => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'dl-btn rm-btn'
    button.textContent = '×'
    button.title = REMOVE_BUTTON_TITLE
    const stop = (e: Event): void => e.stopPropagation()
    button.addEventListener('mousedown', stop)
    button.addEventListener('dblclick', stop)
    button.addEventListener('click', (e) => {
      e.stopPropagation()
      closeMenu()
      const id = Number(button.dataset['trackId'])
      if (Number.isFinite(id)) removeTrack(id)
    })
    return button
  }

  const scan = (): void => {
    timer = undefined
    lastScan = Date.now()
    const rows: { row: HTMLElement; index: number | null }[] = []
    for (const column of document.querySelectorAll<HTMLElement>(TITLES_SELECTOR)) {
      for (const row of column.querySelectorAll<HTMLElement>(':scope > .track-cell')) {
        rows.push({ row, index: rowIndexFromText(row.firstElementChild?.textContent ?? row.textContent ?? '') })
      }
    }
    // getPlaylistTracks() devuelve el mismo array mientras la lista no cambia; solo se pide si hace falta.
    const tracks = needsTracks(rows.map((r) => r.index)) ? webamp.getPlaylistTracks() : []
    for (const { row, index } of rows) {
      const track = index == null ? undefined : tracks[index]
      const videoId = track?.url ? videoIdFromYtUrl(track.url) : null
      let button = row.querySelector<HTMLButtonElement>(':scope > .dl-btn:not(.add-btn):not(.rm-btn)')
      let addButton = row.querySelector<HTMLButtonElement>(':scope > .add-btn')
      let removeButton = row.querySelector<HTMLButtonElement>(':scope > .rm-btn')
      const wantAdd = !!onLike || !!onAddToPlaylist
      // Quitar de la lista: en todas las filas (YouTube, local, Spotify...).
      if (!track) {
        removeButton?.remove()
      } else {
        if (!removeButton) {
          removeButton = makeRemoveButton()
          row.append(removeButton)
        }
        removeButton.dataset['trackId'] = String(track.id)
        // Con botones de YouTube a su lado, el × va a la izquierda de ellos; solo, queda al borde.
        removeButton.classList.toggle('rm-solo', !videoId)
      }
      if (!videoId || !track) {
        button?.remove()
        addButton?.remove()
        continue
      }
      const title = track.title || track.defaultName || videoId
      if (!button) {
        button = makeButton('download')
        row.append(button)
      }
      button.dataset['videoId'] = videoId
      button.dataset['title'] = title
      paint(button, videoId)
      if (!wantAdd) continue
      if (!addButton) {
        addButton = makeButton('add')
        row.append(addButton)
      }
      addButton.dataset['videoId'] = videoId
      addButton.dataset['title'] = title
    }
  }
  const schedule = (): void => {
    if (timer !== undefined) return
    timer = setTimeout(scan, Math.max(0, SCAN_THROTTLE_MS - (Date.now() - lastScan)))
  }

  const observer = new MutationObserver((records) => {
    // Los cambios que hacemos nosotros (añadir/quitar el botón) no provocan otro recorrido.
    const foreign = records.some((r) => !insideOwnButton(r.target) && (r.type !== 'childList' || [...r.addedNodes, ...r.removedNodes].some((n) => !isOwnNode(n))))
    if (foreign) schedule()
  })
  observer.observe(document.getElementById('webamp') ?? document.body, { childList: true, subtree: true, characterData: true })
  // La lista también cambia sin tocar el texto de las filas (p. ej. reordenar títulos iguales).
  const unsubscribeStore = webamp.store.subscribe(schedule)

  const offChange = api.onDlChange((job) => {
    latest.set(job.videoId, job)
    schedule()
  })
  api.dlList().then(
    (jobs) => {
      for (const job of jobs) if (!latest.has(job.videoId)) latest.set(job.videoId, job)
      schedule()
    },
    () => undefined
  )

  const onDocDown = (e: Event): void => {
    if (menu && !menu.contains(e.target as Node)) closeMenu()
  }
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && menu) {
      e.stopPropagation()
      closeMenu()
    }
  }
  document.addEventListener('mousedown', onDocDown, true)
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('blur', closeMenu)
  // Al desplazar la lista el botón se mueve: el menú se cierra.
  document.addEventListener('wheel', closeMenu, true)
  document.addEventListener('scroll', closeMenu, true)
  schedule()

  const dispose = (): void => {
    observer.disconnect()
    unsubscribeStore()
    offChange()
    clearTimeout(timer)
    document.removeEventListener('mousedown', onDocDown, true)
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('blur', closeMenu)
    document.removeEventListener('wheel', closeMenu, true)
    document.removeEventListener('scroll', closeMenu, true)
    closeMenu()
    document.querySelectorAll('.dl-btn').forEach((b) => b.remove())
  }
  return Object.assign(dispose, {
    /** Olvida los trabajos terminados/fallidos/cancelados (tras "Quitar terminadas"). */
    forgetFinished(): void {
      for (const [id, job] of latest) if (job.status === 'done' || job.status === 'error' || job.status === 'cancelled') latest.delete(id)
      schedule()
    }
  })
}
