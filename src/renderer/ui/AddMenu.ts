import type { LibraryResult } from '@shared/types'

export interface AddActions {
  /** "Archivos…": diálogo nativo; devuelve rutas de audio (vacío si se cancela). */
  pickFiles(): Promise<LibraryResult>
  /** "Carpeta…": ídem para una carpeta. */
  pickFolder(): Promise<LibraryResult>
  /** Agrega rutas al final de la lista (sin reproducir ni reemplazar). */
  add(result: LibraryResult): void
  /** "YouTube…": abre el diálogo de YouTube. */
  openYouTube(): void
  /**
   * Accesos que antes eran botones sueltos arriba (ocultos): cada uno pulsa el botón `buttonId`
   * (así se conservan sus reglas de exclusión y su estado) y se marca con ✓ si está activo (`.on`).
   */
  extras?: ReadonlyArray<{ label: string; buttonId: string }>
}

/**
 * Menú propio del botón +ADD de la lista. El menú de Webamp se recorta con la ventana pequeña,
 * así que se intercepta el clic (en captura) y se abre este, anclado sobre el botón y recortado
 * al área visible de la ventana. Es pequeño (~130x150 px con los accesos) y +ADD solo existe con la lista
 * abierta, así que siempre cabe: no hace falta pedir tamaño mínimo de ventana (a diferencia del
 * diálogo de skins). Esc o clic fuera lo cierran.
 */
export class AddMenu {
  private readonly root = document.createElement('div')

  constructor(private readonly actions: AddActions) {
    this.root.id = 'add-menu'
    this.root.hidden = true
    this.root.setAttribute('role', 'menu')
    this.root.append(
      this.item('Archivos…', () => this.run(actions.pickFiles)),
      this.item('Carpeta…', () => this.run(actions.pickFolder)),
      this.item('YouTube…', () => {
        this.close()
        actions.openYouTube()
      })
    )
    if (actions.extras?.length) {
      const separator = document.createElement('hr')
      this.root.append(separator)
      for (const extra of actions.extras) {
        const entry = this.item(extra.label, () => {
          this.close()
          document.getElementById(extra.buttonId)?.click()
        })
        entry.dataset.buttonId = extra.buttonId
        entry.dataset.label = extra.label
        this.root.append(entry)
      }
    }
    document.body.append(this.root)

    // Captura en window: llega antes que Webamp (React escucha en su raíz) y le corta el clic.
    window.addEventListener(
      'click',
      (event) => {
        const button = (event.target as Element | null)?.closest?.('#playlist-add-menu')
        if (button == null) return
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation()
        // Los menús de Webamp (REM/SEL/MISC/LIST) se cierran con un clic "fuera" en document;
        // como aquí se corta el clic, se simula uno sobre el body para que se cierren.
        document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        if (this.isOpen) this.close()
        else this.open(button.getBoundingClientRect())
      },
      true
    )
    window.addEventListener(
      'pointerdown',
      (event) => {
        const target = event.target as Element | null
        // Pulsar +ADD con el menú abierto lo cierra (lo gestiona el `click`, que no debe reabrirlo).
        if (this.isOpen && !this.root.contains(target) && !target?.closest?.('#playlist-add-menu')) this.close()
      },
      true
    )
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape' && this.isOpen) {
          event.preventDefault()
          event.stopPropagation()
          this.close()
        }
      },
      true
    )
    window.addEventListener('blur', () => this.close())
  }

  get isOpen(): boolean {
    return !this.root.hidden
  }

  close(): void {
    this.root.hidden = true
  }

  private open(anchor: DOMRect): void {
    // Marca con ✓ los accesos cuyo botón está activo (VIDEO encendido, diálogo abierto...).
    for (const entry of this.root.querySelectorAll<HTMLButtonElement>('button[data-button-id]')) {
      const on = document.getElementById(entry.dataset.buttonId ?? '')?.classList.contains('on') === true
      entry.textContent = `${on ? '✓ ' : ''}${entry.dataset.label ?? ''}`
    }
    this.root.hidden = false
    const { width, height } = this.root.getBoundingClientRect()
    // Se abre hacia arriba (como los menús de Winamp); si no cabe, hacia abajo; siempre dentro.
    const above = anchor.top - height
    const top = above >= 0 ? above : anchor.bottom
    this.root.style.left = `${Math.max(0, Math.min(anchor.left, window.innerWidth - width))}px`
    this.root.style.top = `${Math.max(0, Math.min(top, window.innerHeight - height))}px`
    this.root.querySelector('button')?.focus()
  }

  private run(pick: () => Promise<LibraryResult>): void {
    this.close()
    pick().then(
      (result) => {
        if (result.paths.length > 0 || result.truncated) this.actions.add(result)
      },
      (error: unknown) => console.error('No se pudieron agregar los archivos', error)
    )
  }

  private item(label: string, onclick: () => void): HTMLButtonElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.setAttribute('role', 'menuitem')
    button.addEventListener('click', onclick)
    return button
  }
}
