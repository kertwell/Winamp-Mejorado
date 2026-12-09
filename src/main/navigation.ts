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

/** URL a abrir en el navegador del sistema, o `null` si no es `https:` válida. */
export function externalUrlToOpen(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' ? parsed.href : null
  } catch {
    return null
  }
}
