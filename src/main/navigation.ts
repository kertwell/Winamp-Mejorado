/**
 * Reglas de navegación de la ventana principal (sin dependencias de Electron, para tests).
 *
 * - La ventana solo puede mostrar la propia app: en desarrollo el servidor de Vite
 *   (`ELECTRON_RENDERER_URL`, se compara el origen) y empaquetada el `index.html` local (se
 *   compara la ruta del `file://`, cuyo origen es opaco).
 * - Los enlaces externos (p. ej. "Webamp..." del menú contextual o el enlace "about") nunca abren
 *   una ventana de Electron: solo `https:` y en el navegador del sistema.
 */

/** ¿`target` pertenece a la app cargada desde `appUrl`? */
export function isAppUrl(target: string, appUrl: string): boolean {
  let t: URL
  let app: URL
  try {
    t = new URL(target)
    app = new URL(appUrl)
  } catch {
    return false
  }
  if (app.protocol === 'file:') return t.protocol === 'file:' && t.host === app.host && t.pathname === app.pathname
  return t.origin === app.origin
}

/** Repositorio de Winap-Mejorado: a donde llevan el logo y el "Webamp..." del menú. */
export const REPO_URL = 'https://github.com/kertwell/Winamp-Mejorado'

/** Los enlaces propios de Webamp (logo, menú "Webamp...") apuntan a su sitio o a su repositorio. */
function isWebampOwnLink(parsed: URL): boolean {
  const host = parsed.hostname.toLowerCase()
  if (host === 'webamp.org' || host === 'www.webamp.org') return true
  return host === 'github.com' && /^\/captbaritone\/webamp(\/|$)/i.test(parsed.pathname)
}

/**
 * URL a abrir en el navegador del sistema, o `null` si no es `https:` válida. Los enlaces propios
 * de Webamp se reemplazan por el repositorio de este proyecto.
 */
export function externalUrlToOpen(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return null
    return isWebampOwnLink(parsed) ? REPO_URL : parsed.href
  } catch {
    return null
  }
}
