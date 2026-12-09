import {
  boundingBox,
  menuExtent,
  needsMove,
  stackVertically,
  type Point,
  type Rect,
  type Size,
  type WindowRect
} from '@shared/layout'

/** Elementos de ventana de Webamp (principal, ecualizador, lista, sus versiones "shade" y gen-windows). */
const WINDOW_SELECTOR = '#webamp .window'

/**
 * Menús desplegables de Webamp (clic derecho, EQ → Load, MISC...): viven fuera de las ventanas, en
 * `#webamp-context-menu`; los submenús son `ul` anidados que solo se ven al pasar el ratón. Cuentan
 * en la caja para que la ventana nativa crezca y se vean completos mientras están abiertos.
 */
const MENU_SELECTOR = '#webamp-context-menu ul'

/** id del elemento DOM -> clave de ventana en el store de Webamp. */
const WINDOW_KEYS: Record<string, string> = {
  'main-window': 'main',
  'equalizer-window': 'equalizer',
  'playlist-window': 'playlist',
  'playlist-window-shade': 'playlist'
}

export interface FitOptions {
  /** Tamaño (px CSS) de la caja que envuelve las ventanas; solo se llama cuando cambia. */
  onSize(size: Size): void
  /** Pide mover ventanas de Webamp (coordenadas de `stage`) para dejarlas apiladas sin huecos. */
  onRestack?(positions: Record<string, Point>): void
}

/**
 * Mantiene la ventana nativa del tamaño exacto de las ventanas de Webamp.
 *
 * Mide la caja que envuelve todas las `.window` (en píxeles CSS, relativa a `stage`), desplaza
 * `stage` con `transform` para que esa caja quede en el origen de la página y avisa a `onSize`
 * solo cuando el ancho o el alto cambian. Devuelve una función para dejar de observar.
 */
export function startFit(stage: HTMLElement, options: FitOptions): () => void {
  let last: Size | null = null
  let lastTransform = ''
  let frame = 0
  let restackAttempts = 0
  const resizeObserver = new ResizeObserver(schedule)

  function measure(): void {
    frame = 0
    const stageRect = stage.getBoundingClientRect()
    const rects: Rect[] = []
    const keyed: WindowRect[] = []
    stage.querySelectorAll<HTMLElement>(WINDOW_SELECTOR).forEach((el) => {
      resizeObserver.observe(el)
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) return // ventana oculta
      const rect = { x: r.left - stageRect.left, y: r.top - stageRect.top, width: r.width, height: r.height }
      rects.push(rect)
      const key = WINDOW_KEYS[el.id]
      if (key != null) keyed.push({ key, ...rect })
    })

    if (options.onRestack != null) {
      const positions = stackVertically(keyed)
      if (!needsMove(keyed, positions)) restackAttempts = 0
      else if (restackAttempts < 3) {
        // Webamp re-renderiza y el MutationObserver vuelve a medir con las nuevas posiciones.
        // El tope evita un bucle si Webamp no aplicara las posiciones pedidas.
        restackAttempts++
        options.onRestack(positions)
        return
      }
    }

    let box = boundingBox(rects)
    if (box == null) return
    // Menús abiertos: solo estiran la caja hacia la derecha y abajo (sin mover el origen).
    const origin = { x: box.x, y: box.y }
    const menuRects: Rect[] = []
    document.querySelectorAll<HTMLElement>(MENU_SELECTOR).forEach((menu) => {
      const r = menu.getBoundingClientRect()
      const extent = menuExtent({ x: r.left - stageRect.left, y: r.top - stageRect.top, width: r.width, height: r.height }, origin)
      if (extent != null) menuRects.push(extent)
    })
    if (menuRects.length > 0) box = boundingBox([...rects, ...menuRects]) ?? box
    const x = Math.floor(box.x)
    const y = Math.floor(box.y)
    const size: Size = { width: Math.ceil(box.x + box.width) - x, height: Math.ceil(box.y + box.height) - y }
    const transform = `translate(${-x}px, ${-y}px)`
    if (transform !== lastTransform) {
      lastTransform = transform
      stage.style.transform = transform
    }
    if (last == null || last.width !== size.width || last.height !== size.height) {
      last = size
      options.onSize(size)
    }
  }

  function schedule(): void {
    if (frame === 0) frame = requestAnimationFrame(measure)
  }

  const mutationObserver = new MutationObserver((records) => {
    // Ignorar el cambio de `transform` que hacemos nosotros sobre `stage`.
    if (records.every((r) => r.target === stage && r.type === 'attributes')) return
    schedule()
  })
  mutationObserver.observe(stage, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['style', 'class']
  })
  // Los submenús aparecen al pasar el ratón (sin cambio de clase/estilo): con un menú abierto se
  // vuelve a medir en cada movimiento.
  const onHover = (): void => {
    if (document.querySelector(MENU_SELECTOR) != null) schedule()
  }
  document.addEventListener('mouseover', onHover)
  // El menú se monta fuera de `stage`: se observa el cuerpo solo para altas/bajas de nodos.
  const bodyObserver = new MutationObserver(() => schedule())
  bodyObserver.observe(document.body, { childList: true, subtree: true })
  schedule()

  return () => {
    document.removeEventListener('mouseover', onHover)
    bodyObserver.disconnect()
    mutationObserver.disconnect()
    resizeObserver.disconnect()
    if (frame !== 0) cancelAnimationFrame(frame)
  }
}

/**
 * Anula el arrastre por JavaScript de Webamp (que movería las ventanas dentro de la página y
 * separaría el bloque). Webamp solo arrastra si el `mousedown`/`touchstart` tiene como destino
 * un elemento `.draggable`; cortamos ese evento en fase de captura, antes de que llegue a la raíz
 * de React. Las barras de título ni siquiera reciben estos eventos: allí arrastra el sistema.
 */
export function disableWebampDrag(): void {
  const stop = (event: Event): void => {
    const target = event.target
    if (target instanceof Element && target.classList.contains('draggable')) event.stopPropagation()
  }
  window.addEventListener('mousedown', stop, true)
  window.addEventListener('touchstart', stop, true)
}
