/**
 * Cierra los menús desplegables de Webamp (clic derecho en la lista, ventanas...) al interactuar
 * con cualquier cosa fuera de ellos. Webamp solo los cierra con un `click` que llegue hasta el
 * documento; muchos elementos (barras de título, deslizadores, la propia lista) consumen el ratón
 * al arrastrar y ese `click` nunca llega, o el clic ocurre fuera de la ventana de la app.
 *
 * El cierre es el propio de Webamp: se le entrega el `click` de "clic fuera" que espera.
 */

const MENU_SELECTOR = '#webamp-context-menu'

const menuOpen = (): boolean => document.querySelector(MENU_SELECTOR) != null

/** Equivale a un clic suelto fuera del menú: Webamp lo escucha en `document` y cierra el suyo. */
function dismiss(): void {
  document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }))
}

/** Instala el cierre por clic fuera, Escape y pérdida de foco. Devuelve la baja. */
export function installMenuDismiss(): () => void {
  const onDown = (event: Event): void => {
    if (!menuOpen()) return
    // Un clic dentro del menú lo gestiona Webamp (elegir una opción); aquí solo lo de fuera.
    if ((event.target as Element | null)?.closest?.(MENU_SELECTOR) != null) return
    dismiss()
  }
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && menuOpen()) dismiss()
  }
  const onBlur = (): void => {
    if (menuOpen()) dismiss()
  }
  // Captura en `window`: antes de que los arrastres o `stopPropagation` de Webamp se queden con el
  // evento. `pointerdown` llega siempre (barras de título, deslizadores del ecualizador); el
  // `mousedown` se deja por si algún entorno no emite eventos de puntero.
  window.addEventListener('pointerdown', onDown, true)
  window.addEventListener('mousedown', onDown, true)
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('blur', onBlur)
  return () => {
    window.removeEventListener('pointerdown', onDown, true)
    window.removeEventListener('mousedown', onDown, true)
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('blur', onBlur)
  }
}
