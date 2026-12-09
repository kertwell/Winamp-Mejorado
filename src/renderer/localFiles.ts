import type { LibraryResult } from '@shared/types'

const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes('Files') === true

/**
 * Arrastrar y soltar desde el Explorador. Se intercepta en captura (antes que Webamp) y se
 * corta la propagación, para que Webamp nunca cree sus URLs `blob:` (no persistentes) con los
 * archivos de audio. Se convierten a rutas reales con `pathForDroppedFile` y las carpetas se
 * recorren en el proceso principal (`expandPaths`); lo que no sea audio se ignora sin avisar.
 * `onResult` recibe rutas de audio ya ordenadas (o `truncated`).
 *
 * Si se suelta un único .wsz se llama a `onSkin` (la misma ruta que el selector de skins);
 * otras skins/.eqf sueltos se ignoran.
 */
export function installDropTarget(
  onResult: (result: LibraryResult) => void,
  onSkin: (file: File) => void
): void {
  const allow = (event: DragEvent): void => {
    if (!hasFiles(event)) return
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  }
  window.addEventListener('dragenter', allow, true)
  window.addEventListener('dragover', allow, true)
  window.addEventListener(
    'drop',
    (event) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      const files = [...(event.dataTransfer?.files ?? [])]
      if (files.length === 1 && /\.wsz$/i.test(files[0]!.name)) {
        onSkin(files[0]!)
        return
      }
      // Las rutas se leen ya (el DataTransfer deja de ser válido tras el evento).
      const dropped = files
        .map((file) => window.api.pathForDroppedFile(file))
        .filter((path) => path !== '')
      if (dropped.length === 0) return
      window.api.expandPaths(dropped).then(
        (result) => {
          if (result.paths.length > 0 || result.truncated) onResult(result)
        },
        (error: unknown) => console.error('No se pudieron agregar los archivos soltados', error)
      )
    },
    true
  )
}

let noticeTimer: ReturnType<typeof setTimeout> | undefined

/** Aviso breve y visible dentro de la ventana (p. ej. cuando se recortó la lista). */
export function showNotice(message: string): void {
  let box = document.getElementById('notice')
  if (box == null) {
    box = document.createElement('div')
    box.id = 'notice'
    box.setAttribute('role', 'status')
    document.body.append(box)
  }
  box.textContent = message
  box.hidden = false
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (box!.hidden = true), 6000)
}
