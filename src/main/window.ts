import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BrowserWindow, ipcMain, screen, shell, type IpcMainEvent } from 'electron'
import { clampToWorkArea, contentSizeFor, isValidSize, stepZoom, ZOOM_STEPS, type Point, type Size } from '@shared/layout'
import { externalUrlToOpen, isAppUrl } from './navigation'

/** Espera tras el último 'moved' / cambio de pantallas antes de reajustar el tamaño. */
const REFIT_DEBOUNCE_MS = 250

/**
 * Ventana real (sin marco, sin transparencia) del tamaño exacto del conjunto Webamp.
 *
 * - El arrastre lo hace el sistema operativo (`-webkit-app-region: drag` en las barras de
 *   título), así que cruza monitores con escalas distintas sin código propio.
 * - Nunca se llama setBounds/setPosition mientras se arrastra: solo `setContentSize` cuando el
 *   renderer avisa que cambió la caja de las ventanas de Webamp (`window:fit`).
 * - El renderer mide en píxeles CSS (sin zoom); aquí se multiplica por el zoom para obtener DIP.
 * - Tamaño mínimo temporal (`window:min-size`): el diálogo de skins es HTML propio y necesita más
 *   sitio que los 275x116 de la ventana principal sola. Al abrirlo el renderer pide un mínimo
 *   (px CSS) y al cerrarlo lo quita; el tamaño final es max(bloque Webamp, mínimo) por eje. Solo
 *   se llama a `setContentSize` en esos dos momentos (y cuando cambia el bloque), nunca en bucle.
 *   Si el tamaño ampliado no cabe en el área útil de la pantalla actual, la ventana se mueve UNA
 *   vez (antes de crecer) para quedar dentro de esa pantalla —si no, crecería hacia el monitor
 *   vecino y Windows le cambiaría el DPI—, y al cerrar el diálogo vuelve a su sitio si el
 *   usuario no la movió entretanto.
 * - Tras un cambio de DPI (cruzar monitores) Windows puede dejar la ventana 1 DIP más grande o
 *   más chica: `'moved'` (fin del arrastre) y `display-metrics-changed` llaman a `apply()` con
 *   debounce. `apply()` es idempotente (no hace nada si el tamaño ya es el correcto).
 * - Seguridad: sandbox, sin ventanas nuevas (los enlaces https se abren en el navegador del
 *   sistema), sin navegar fuera de la app y sin conceder permisos.
 */
export interface MainWindowOptions {
  /** Zoom inicial (se ignora si no es uno de los pasos válidos). */
  zoom?: number
  /** Se llama cada vez que el usuario cambia el zoom (para persistirlo). */
  onZoomChange?(zoom: number): void
}

export function createMainWindow(options: MainWindowOptions = {}): BrowserWindow {
  const win = new BrowserWindow({
    width: 275,
    height: 116,
    useContentSize: true,
    frame: false,
    transparent: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: '#000',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // El preload solo usa contextBridge, ipcRenderer y webUtils (disponibles con sandbox) y
      // electron-vite lo empaqueta en un único CJS que solo hace require('electron').
      sandbox: true,
      contextIsolation: true
    }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const indexFile = join(__dirname, '../renderer/index.html')
  const appUrl = devUrl || pathToFileURL(indexFile).href

  // Nada de ventanas nuevas de Electron: los enlaces https van al navegador del sistema.
  win.webContents.setWindowOpenHandler(({ url }) => {
    const external = externalUrlToOpen(url)
    if (external != null) void shell.openExternal(external)
    return { action: 'deny' }
  })
  // La ventana nunca sale de la app (un enlace o un archivo soltado fuera de Webamp).
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url, appUrl)) event.preventDefault()
  })
  win.webContents.on('will-redirect', (event, url) => {
    if (!isAppUrl(url, appUrl)) event.preventDefault()
  })
  // La app no necesita ningún permiso (cámara, micrófono, notificaciones, etc.).
  win.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  win.webContents.session.setPermissionCheckHandler(() => false)

  let zoom = (ZOOM_STEPS as readonly number[]).includes(options.zoom ?? NaN) ? options.zoom! : 1
  let lastSize: Size | null = null
  let minSize: Size | null = null
  let shown = false
  /** Posición previa y posición a la que se movió la ventana al abrir el diálogo (I2). */
  let parked: { from: Point; to: Point } | null = null
  /** `true` mientras la propia app redimensiona/mueve la ventana (sus eventos no reajustan). */
  let adjusting = false
  const adjust = (change: () => void): void => {
    adjusting = true
    try {
      change()
    } finally {
      adjusting = false
    }
  }

  /** Tamaño de contenido (DIP) que debería tener la ventana; `null` si aún no se conoce. */
  const targetSize = (): Size | null => {
    if (lastSize == null) return null
    let { width, height } = contentSizeFor(lastSize, zoom)
    if (minSize != null) {
      // El mínimo del diálogo no debe exceder el área útil de la pantalla actual.
      const area = screen.getDisplayMatching(win.getBounds()).workAreaSize
      const min = contentSizeFor(minSize, zoom)
      width = Math.max(width, Math.min(min.width, area.width))
      height = Math.max(height, Math.min(min.height, area.height))
    }
    return { width, height }
  }

  /** Idempotente: solo llama a `setContentSize` si el tamaño actual no es el correcto. */
  const apply = (): void => {
    if (win.isDestroyed()) return
    win.webContents.setZoomFactor(zoom)
    const target = targetSize()
    if (target == null) return
    const [currentWidth, currentHeight] = win.getContentSize()
    if (currentWidth !== target.width || currentHeight !== target.height) {
      adjust(() => win.setContentSize(target.width, target.height))
    }
  }

  /** Al abrir el diálogo: si el tamaño ampliado no cabe en la pantalla actual, se mueve una vez. */
  const keepInsideWorkArea = (): void => {
    const target = targetSize()
    if (target == null || win.isDestroyed()) return
    const bounds = win.getBounds()
    const area = screen.getDisplayMatching(bounds).workArea
    // Ventana sin marco: tamaño exterior = tamaño de contenido.
    const next = clampToWorkArea({ x: bounds.x, y: bounds.y }, target, area)
    if (next.x === bounds.x && next.y === bounds.y) return
    adjust(() => win.setPosition(next.x, next.y))
    const [x, y] = win.getPosition()
    parked = { from: { x: bounds.x, y: bounds.y }, to: { x, y } }
  }

  /** Al cerrar el diálogo: vuelve a la posición previa si el usuario no la movió entretanto. */
  const restorePosition = (): void => {
    const previous = parked
    parked = null
    if (previous == null || win.isDestroyed()) return
    const [x, y] = win.getPosition()
    if (x === previous.to.x && y === previous.to.y) adjust(() => win.setPosition(previous.from.x, previous.from.y))
  }

  // Reajuste tras cruzar monitores (DPI distinto) o cambiar la configuración de pantallas.
  // Con debounce y sin escuchar 'move'/'resize': un solo apply() al final de cada cambio.
  let refitTimer: NodeJS.Timeout | null = null
  const scheduleRefit = (): void => {
    if (adjusting || win.isDestroyed()) return
    if (refitTimer != null) clearTimeout(refitTimer)
    refitTimer = setTimeout(() => {
      refitTimer = null
      apply()
    }, REFIT_DEBOUNCE_MS)
  }
  win.on('moved', scheduleRefit)
  screen.on('display-metrics-changed', scheduleRefit)

  // Red de seguridad: si el renderer nunca llega a pedir `window:fit` (fallo de carga, crash,
  // excepción), la ventana se muestra igual para no quedar invisible para siempre.
  let fallbackTimer: NodeJS.Timeout | null = setTimeout(() => showOnce(), 8000)
  const showOnce = (): void => {
    if (fallbackTimer != null) {
      clearTimeout(fallbackTimer)
      fallbackTimer = null
    }
    if (shown || win.isDestroyed()) return
    shown = true
    win.center()
    win.show()
  }

  const onFit = (event: IpcMainEvent, size: unknown): void => {
    if (event.sender !== win.webContents || !isValidSize(size)) return
    lastSize = { width: size.width, height: size.height }
    apply()
    showOnce()
  }

  const onMinSize = (event: IpcMainEvent, size: unknown): void => {
    if (event.sender !== win.webContents) return
    const wasActive = minSize != null
    if (size === null) minSize = null
    else if (isValidSize(size)) minSize = { width: size.width, height: size.height }
    else return
    // Abrir: primero dentro de la pantalla, luego crecer. Cerrar: primero encoger, luego volver.
    if (!wasActive && minSize != null) keepInsideWorkArea()
    apply()
    if (wasActive && minSize == null) restorePosition()
  }

  const onControl = (event: IpcMainEvent, action: unknown): void => {
    if (event.sender !== win.webContents) return
    if (action === 'close') win.close()
    else if (action === 'minimize') win.minimize()
  }

  ipcMain.on('window:fit', onFit)
  ipcMain.on('window:control', onControl)
  ipcMain.on('window:min-size', onMinSize)
  win.webContents.on('did-fail-load', showOnce)
  win.webContents.on('render-process-gone', showOnce)
  win.on('closed', () => {
    if (fallbackTimer != null) clearTimeout(fallbackTimer)
    fallbackTimer = null
    if (refitTimer != null) clearTimeout(refitTimer)
    refitTimer = null
    screen.removeListener('display-metrics-changed', scheduleRefit)
    ipcMain.removeListener('window:fit', onFit)
    ipcMain.removeListener('window:control', onControl)
    ipcMain.removeListener('window:min-size', onMinSize)
  })

  // El zoom se reaplica tras cada carga (Chromium lo puede restablecer al navegar).
  win.webContents.on('did-finish-load', apply)
  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => undefined)

  // Ctrl + `+` / `-` / `0`: zoom propio (y se impide el zoom del menú por defecto, que no
  // reajustaría la ventana).
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return
    let direction: 1 | -1 | 0 | null = null
    if (input.key === '+' || input.key === '=' || input.code === 'NumpadAdd') direction = 1
    else if (input.key === '-' || input.key === '_' || input.code === 'NumpadSubtract') direction = -1
    else if (input.key === '0' || input.code === 'Numpad0') direction = 0
    if (direction == null) return
    event.preventDefault()
    const next = stepZoom(zoom, direction)
    if (next === zoom) return
    zoom = next
    apply()
    options.onZoomChange?.(zoom)
  })

  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(indexFile)

  return win
}
