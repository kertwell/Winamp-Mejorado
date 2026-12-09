import { clampToWorkArea, type Rect, type Size } from '@shared/layout'
import type { VideoWindowSettings, YtPlayerState } from '@shared/types'

/**
 * Modo video del reproductor oculto de YouTube Music (lógica pura, sin Electron).
 *
 * La ventana de video ES la ventana del reproductor (`YtPlayerWindow`): no hay un segundo
 * reproductor. `VIDEO_CSS` deja visible solo la superficie de video de `#movie_player`.
 */

/** Tamaño mínimo (DIP) de la ventana de video: más chico no sirve para ver nada. */
export const VIDEO_MIN_SIZE: Size = { width: 240, height: 135 }

/** Tamaño (DIP) la primera vez que se abre la ventana de video (16:9). */
export const VIDEO_DEFAULT_SIZE: Size = { width: 854, height: 480 }

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

/** Superficie común de dos rectángulos (0 si no se tocan). */
function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

/**
 * Rectángulo (DIP, enteros) para la ventana de video, totalmente dentro de alguna área útil
 * (`screen.getAllDisplays()[i].workArea`):
 * - `saved` válido: se usa el área con la que más se solapa (si no toca ninguna —monitor
 *   desconectado— la primera); el tamaño se recorta al área (y nunca baja de `VIDEO_MIN_SIZE`,
 *   salvo que el área sea más chica) y la posición se corrige con `clampToWorkArea`.
 * - sin `saved` (o con números no válidos): `fallback` (recortado al área) centrado en la primera.
 * - sin áreas: `saved` tal cual, o `fallback` en 0,0.
 */
export function fitToWorkAreas(saved: Rect | undefined, workAreas: Rect[], fallback: Size): Rect {
  const valid =
    saved != null &&
    finite(saved.x) &&
    finite(saved.y) &&
    finite(saved.width) &&
    finite(saved.height) &&
    saved.width > 0 &&
    saved.height > 0
  if (workAreas.length === 0) return valid ? { ...saved } : { x: 0, y: 0, ...fallback }
  if (!valid) {
    const area = workAreas[0]
    const width = Math.round(Math.min(fallback.width, area.width))
    const height = Math.round(Math.min(fallback.height, area.height))
    return {
      x: area.x + Math.round((area.width - width) / 2),
      y: area.y + Math.round((area.height - height) / 2),
      width,
      height
    }
  }
  let area = workAreas[0]
  let best = 0
  for (const candidate of workAreas) {
    const o = overlap(saved, candidate)
    if (o > best) {
      best = o
      area = candidate
    }
  }
  const size: Size = {
    width: Math.round(Math.min(Math.max(saved.width, VIDEO_MIN_SIZE.width), area.width)),
    height: Math.round(Math.min(Math.max(saved.height, VIDEO_MIN_SIZE.height), area.height))
  }
  return { ...clampToWorkArea({ x: saved.x, y: saved.y }, size, area), ...size }
}

/** Valida `Settings.videoWindow` leído del disco (puede venir editado o corrupto). */
export function sanitizeVideoWindow(value: unknown): VideoWindowSettings | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { x, y, width, height, fullscreen } = value as Record<string, unknown>
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height) || width <= 0 || height <= 0) return undefined
  return { x, y, width, height, fullscreen: fullscreen === true }
}

/**
 * CSS que se inyecta (origen "user", gana a todo el CSS de la página) en music.youtube.com.
 * Comprobado con Electron 44 contra la página real (dic. 2026):
 * - `#movie_player` vive dentro de `ytmusic-player-page`, que es `position: fixed` con un
 *   `transform: translateY(…)` (la página del reproductor "plegada" fuera de pantalla). Un
 *   `transform` (o `filter`, `contain`, `will-change`…) en un antecesor hace que `position: fixed`
 *   sea relativo a ese antecesor y no a la ventana: por eso se anulan en todo contenedor que
 *   tenga a `#movie_player` dentro (`:has(#movie_player)`).
 * - Todo lo demás se oculta con `visibility` (no `display`): `#movie_player` y su `<video>` siguen
 *   en el DOM y con tamaño, así que el reproductor sigue sonando y el sondeo de estado sigue
 *   leyendo `#movie_player` como siempre.
 * - La superficie no recibe clics ni selección (`pointer-events`/`user-select`); además el proceso
 *   principal bloquea el ratón y el teclado hacia la página (`before-mouse-event`/`before-input-event`).
 * - Pistas solo-audio (`MUSIC_VIDEO_TYPE_ATV`): YouTube Music oculta `#song-video`
 *   (`display: none`; no hay imagen). En vez de quedar en negro sin más, el proceso principal añade
 *   `NO_VIDEO_CSS` según `hasVideo`. Durante un anuncio `#song-video` se fuerza visible.
 */
export const VIDEO_CSS = `
html, body {
  background: #000 !important;
  overflow: hidden !important;
  cursor: default !important;
}
body * {
  visibility: hidden !important;
  pointer-events: none !important;
  user-select: none !important;
}
body *:has(#movie_player) {
  transform: none !important;
  filter: none !important;
  backdrop-filter: none !important;
  perspective: none !important;
  contain: none !important;
  will-change: auto !important;
  clip-path: none !important;
}
#song-video:has(#movie_player.ad-showing) {
  display: block !important;
}
#movie_player {
  position: fixed !important;
  inset: 0 !important;
  width: 100vw !important;
  height: 100vh !important;
  margin: 0 !important;
  z-index: 2147483647 !important;
  background: #000 !important;
  pointer-events: none !important;
  user-select: none !important;
}
#movie_player .html5-video-container,
#movie_player video {
  visibility: visible !important;
  position: absolute !important;
  inset: 0 !important;
  left: 0 !important;
  top: 0 !important;
  width: 100% !important;
  height: 100% !important;
  margin: 0 !important;
}
#movie_player video {
  object-fit: contain !important;
}
`

/**
 * Aviso para temas sin video. Lo pone y quita el proceso principal según `hasVideo` (la misma
 * fuente que ve el renderer), no según el DOM de YouTube Music.
 */
export const NO_VIDEO_CSS = `
body::after {
  content: 'Este tema no tiene video' !important;
  visibility: visible !important;
  position: fixed !important;
  inset: 0 !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  color: #9a9a9a !important;
  font: 16px/1.4 'Segoe UI', sans-serif !important;
  z-index: 2147483647 !important;
  pointer-events: none !important;
}
`

/**
 * ¿Mostrar el aviso "sin video"? Solo para el tema actual, ya sonando o en pausa (no mientras
 * carga, para no parpadear entre temas), sin anuncio y con `hasVideo` falso.
 */
export function showsNoVideoLabel(state: YtPlayerState, current: string): boolean {
  return (
    !state.hasVideo &&
    !state.ad &&
    state.videoId !== '' &&
    state.videoId === current &&
    (state.state === 'playing' || state.state === 'paused')
  )
}
