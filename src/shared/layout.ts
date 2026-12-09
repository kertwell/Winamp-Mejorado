/** Rectángulo en píxeles CSS (x/y = esquina superior izquierda). */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Size {
  width: number
  height: number
}

/** Caja mínima que envuelve todos los rectángulos; `null` si no hay ninguno. */
export function boundingBox(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const r of rects) {
    left = Math.min(left, r.x)
    top = Math.min(top, r.y)
    right = Math.max(right, r.x + r.width)
    bottom = Math.max(bottom, r.y + r.height)
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}

export interface Point {
  x: number
  y: number
}

/** Rectángulo de una ventana de Webamp identificada por su clave (`main`, `equalizer`, `playlist`). */
export interface WindowRect extends Rect {
  key: string
}

/** Orden de desempate al apilar (el de Winamp). */
const STACK_ORDER = ['main', 'equalizer', 'playlist']

/**
 * Posiciones para dejar las ventanas apiladas en columna, sin huecos ni solapes: se ordenan
 * por su `y` actual (empates según `STACK_ORDER`) y cada una se coloca justo debajo de la
 * anterior, alineadas a la `x` mínima. Así, al cerrar el ecualizador la lista sube, y al
 * reabrirlo vuelve a su sitio empujando la lista hacia abajo.
 */
export function stackVertically(windows: WindowRect[]): Record<string, Point> {
  const rank = (key: string): number => {
    const i = STACK_ORDER.indexOf(key)
    return i === -1 ? STACK_ORDER.length : i
  }
  const sorted = [...windows].sort((a, b) => a.y - b.y || rank(a.key) - rank(b.key))
  const positions: Record<string, Point> = {}
  if (sorted.length === 0) return positions
  const x = Math.min(...sorted.map((w) => w.x))
  let y = Math.min(...sorted.map((w) => w.y))
  for (const w of sorted) {
    positions[w.key] = { x, y }
    y += w.height
  }
  return positions
}

/** `true` si alguna ventana no está ya en la posición indicada (tolerancia de medio píxel). */
export function needsMove(windows: WindowRect[], positions: Record<string, Point>): boolean {
  return windows.some((w) => {
    const p = positions[w.key]
    return p != null && (Math.abs(p.x - w.x) > 0.5 || Math.abs(p.y - w.y) > 0.5)
  })
}

/** Niveles de zoom permitidos (Ctrl + `+` / `-` / `0`). */
export const ZOOM_STEPS = [1, 1.25, 1.5, 2, 2.5, 3] as const

/** Siguiente zoom de `ZOOM_STEPS` en la dirección dada; `0` vuelve a 1. */
export function stepZoom(current: number, direction: 1 | -1 | 0): number {
  if (direction === 0) return ZOOM_STEPS[0]
  if (direction === 1) return ZOOM_STEPS.find((z) => z > current) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]
  return [...ZOOM_STEPS].reverse().find((z) => z < current) ?? ZOOM_STEPS[0]
}

/** Tamaño de contenido (DIP) para un tamaño en píxeles CSS con el zoom dado. */
export function contentSizeFor(size: Size, zoom: number): Size {
  return { width: Math.max(1, Math.round(size.width * zoom)), height: Math.max(1, Math.round(size.height * zoom)) }
}

/**
 * Posición (esquina superior izquierda) más cercana a `position` para que un rectángulo de
 * tamaño `size` quede dentro de `area`. Si no cabe en un eje se alinea al borde izquierdo /
 * superior del área (lo importante —barra de título, botón cerrar— queda visible). Devuelve
 * la misma posición si ya cabe. Valores enteros (DIP).
 */
export function clampToWorkArea(position: Point, size: Size, area: Rect): Point {
  const axis = (pos: number, length: number, start: number, areaLength: number): number => {
    if (length >= areaLength) return start
    return Math.round(Math.min(Math.max(pos, start), start + areaLength - length))
  }
  return {
    x: axis(position.x, size.width, area.x, area.width),
    y: axis(position.y, size.height, area.y, area.height)
  }
}

/** Valida un tamaño recibido por IPC (números finitos y positivos). */
export function isValidSize(value: unknown): value is Size {
  if (typeof value !== 'object' || value === null) return false
  const { width, height } = value as Record<string, unknown>
  return (
    typeof width === 'number' &&
    typeof height === 'number' &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0
  )
}

/**
 * Parte de un menú de Webamp que debe caber en la ventana: se recorta para que no empuje el origen
 * (arriba/izquierda de las ventanas) y solo agrande la caja hacia la derecha y abajo. `null` si el
 * menú queda del todo antes del origen o no tiene tamaño.
 */
export function menuExtent(menu: Rect, origin: Point): Rect | null {
  if (menu.width <= 0 || menu.height <= 0) return null
  const left = Math.max(menu.x, origin.x)
  const top = Math.max(menu.y, origin.y)
  const right = menu.x + menu.width
  const bottom = menu.y + menu.height
  if (right <= left || bottom <= top) return null
  return { x: left, y: top, width: right - left, height: bottom - top }
}
