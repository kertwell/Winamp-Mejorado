import { appendFileSync, mkdirSync, statSync, truncateSync } from 'node:fs'
import { dirname } from 'node:path'
import { screen, shell, type BrowserWindow, type Display } from 'electron'
import type { Rect } from '@shared/layout'

export interface DisplayInfo {
  id: number
  scaleFactor: number
  bounds: Rect
  workArea: Rect
}

const rectText = (r: Rect): string => `${r.x},${r.y} ${r.width}x${r.height}`

/** Una línea de texto (sin saltos) con el estado de pantallas y ventana en un instante. */
export function formatSnapshot(input: {
  time: string
  displays: DisplayInfo[]
  window: Rect
  contentSize: { width: number; height: number }
  zoom: number
}): string {
  const displays = input.displays
    .map((d) => `#${d.id} x${d.scaleFactor} ${d.bounds.width}x${d.bounds.height} work=${rectText(d.workArea)}`)
    .join(' | ')
  return (
    `${input.time} displays=[${displays}] window=${rectText(input.window)} ` +
    `content=${input.contentSize.width}x${input.contentSize.height} zoom=${input.zoom}`
  )
}

const MAX_LOG_BYTES = 512 * 1024
const DEBOUNCE_MS = 300

const toInfo = (d: Display): DisplayInfo => ({
  id: d.id,
  scaleFactor: d.scaleFactor,
  bounds: d.bounds,
  workArea: d.workArea
})

/**
 * Registra en `logFile` (una línea por evento) el estado de pantallas y ventana: al iniciar,
 * al terminar de mover la ventana (con debounce) y al cambiar las pantallas. Solo lee; nunca
 * llama setBounds/setPosition. Ctrl+Shift+D abre la carpeta de logs.
 */
export function attachDiagnostics(win: BrowserWindow, logFile: string): void {
  try {
    mkdirSync(dirname(logFile), { recursive: true })
    // Rotación simple: si el archivo es demasiado grande se trunca al arrancar.
    if (statSync(logFile).size > MAX_LOG_BYTES) truncateSync(logFile, 0)
  } catch {
    // Sin archivo previo (o carpeta no creable): appendFileSync lo reintenta y se ignora el fallo.
  }

  const log = (event: string): void => {
    if (win.isDestroyed()) return
    try {
      const line = formatSnapshot({
        time: new Date().toISOString(),
        displays: screen.getAllDisplays().map(toInfo),
        window: win.getBounds(),
        contentSize: { width: win.getContentSize()[0], height: win.getContentSize()[1] },
        zoom: win.webContents.getZoomFactor()
      })
      appendFileSync(logFile, `${event} ${line}\n`)
    } catch {
      // El diagnóstico nunca debe romper la app.
    }
  }

  let timer: NodeJS.Timeout | null = null
  const onMoved = (): void => {
    if (timer != null) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      log('moved')
    }, DEBOUNCE_MS)
  }
  const onDisplayAdded = (): void => log('display-added')
  const onDisplayRemoved = (): void => log('display-removed')
  const onDisplayMetrics = (): void => log('display-metrics-changed')

  win.on('moved', onMoved)
  win.on('move', onMoved)
  screen.on('display-added', onDisplayAdded)
  screen.on('display-removed', onDisplayRemoved)
  screen.on('display-metrics-changed', onDisplayMetrics)

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.control && input.shift && !input.alt && input.key.toLowerCase() === 'd') {
      event.preventDefault()
      void shell.openPath(dirname(logFile))
    }
  })

  win.on('closed', () => {
    if (timer != null) clearTimeout(timer)
    screen.removeListener('display-added', onDisplayAdded)
    screen.removeListener('display-removed', onDisplayRemoved)
    screen.removeListener('display-metrics-changed', onDisplayMetrics)
  })

  log('start')
}
