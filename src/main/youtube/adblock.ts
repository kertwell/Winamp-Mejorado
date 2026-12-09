/**
 * Anuncios de la ventana oculta de YouTube Music: dos capas.
 *
 * 1. Saltador dentro de la página (`buildAdSkipScript` / `buildAdRestoreScript`): es la capa fiable,
 *    porque YouTube suele pegar los anuncios en el propio flujo (server-side) y la red no basta.
 *    Mientras `#movie_player` tiene la clase `ad-showing`: pulsa el botón "Omitir" en cuanto existe
 *    y, como respaldo (anuncio sin botón todavía o no omitible), silencia el `<video>`, lo pone a
 *    16x y lo salta al final. Al terminar el anuncio, `buildAdRestoreScript` devuelve mute y
 *    velocidad a lo que eran. Nunca toca la reproducción normal.
 * 2. Bloqueo de red conservador (`isAdRequest`): solo hosts publicitarios inequívocos.
 *    No se bloquea nada de reproducción ni de seguimiento de YouTube (`/api/stats/*`, `/ptracking`,
 *    googlevideo.com…), porque podría dejar el reproductor colgado; tampoco nada de Google
 *    accounts, así que el inicio de sesión no se ve afectado.
 */

/** Selectores del botón de omitir anuncio (variantes de YouTube conocidas). */
export const SKIP_SELECTORS = [
  '.ytp-skip-ad-button',
  '.ytp-ad-skip-button',
  '.ytp-ad-skip-button-modern',
  '.ytp-ad-skip-button-container button'
]

/** Contenedores del anuncio donde se busca un botón "skip" genérico o por texto. */
export const AD_CONTAINER_SELECTORS = ['.video-ads', '[class*="ytp-ad-player-overlay"]']

/** Velocidad con la que se acelera un anuncio que no se puede omitir. */
export const AD_RATE = 16

/** Cada cuánto se intenta pulsar "Omitir" mientras dura un anuncio. */
export const AD_SKIP_INTERVAL_MS = 250

/** Resultado del script de omitir. */
export interface AdSkipResult {
  ad: boolean
  clicked: boolean
  sped: boolean
  error?: string
}

/** Script (mundo principal de la página) que omite/acelera el anuncio actual. Devuelve `AdSkipResult`. */
export function buildAdSkipScript(): string {
  return `(() => {
  try {
    const p = document.querySelector('#movie_player')
    if (!p || !p.classList.contains('ad-showing')) return { ad: false, clicked: false, sped: false }
    const visible = (el) => !!el && (el.disabled !== true) && (typeof el.getClientRects !== 'function' || el.getClientRects().length > 0)
    let clicked = false
    const click = (el) => { if (visible(el)) { el.click(); clicked = true } }
    for (const sel of ${JSON.stringify(SKIP_SELECTORS)}) {
      for (const el of document.querySelectorAll(sel)) click(el)
    }
    if (!clicked) {
      for (const cs of ${JSON.stringify(AD_CONTAINER_SELECTORS)}) {
        for (const box of document.querySelectorAll(cs)) {
          for (const el of box.querySelectorAll('button')) {
            const cls = String(el.className || '')
            const text = String(el.textContent || '').trim()
            if (/skip/i.test(cls) || /^(omitir|skip)/i.test(text)) click(el)
          }
        }
      }
    }
    let sped = false
    const v = p.querySelector('video')
    if (v) {
      if (!window.__winapAd) window.__winapAd = { muted: !!v.muted, rate: v.playbackRate === ${AD_RATE} ? 1 : v.playbackRate }
      v.muted = true
      v.playbackRate = ${AD_RATE}
      const d = v.duration
      if (Number.isFinite(d) && d > 0 && v.currentTime < d - 0.1) v.currentTime = d - 0.1
      sped = true
    }
    return { ad: true, clicked, sped }
  } catch (e) {
    return { ad: false, clicked: false, sped: false, error: String(e && e.message || e) }
  }
})()`
}

/**
 * Script que deshace lo del saltador cuando el anuncio terminó (`window.__winapAd`): vuelve a
 * poner mute y velocidad. No hace nada si no hay nada guardado o si hay otro anuncio en curso.
 * No des-silencia si el volumen del reproductor está en 0 (lo puso la app).
 */
export function buildAdRestoreScript(): string {
  return `(() => {
  try {
    const saved = window.__winapAd
    if (!saved) return false
    const p = document.querySelector('#movie_player')
    if (p && p.classList.contains('ad-showing')) return false
    const v = p && p.querySelector('video')
    if (v) {
      v.playbackRate = saved.rate
      const silent = typeof p.getVolume === 'function' && p.getVolume() === 0
      if (!saved.muted && !silent) v.muted = false
    }
    window.__winapAd = null
    return true
  } catch (e) {
    return false
  }
})()`
}

/** `Settings.blockAds`: activado salvo que sea exactamente `false`. */
export function adBlockEnabled(value: unknown): boolean {
  return value !== false
}

const AD_HOSTS = ['doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'adservice.google.com']

const isUnder = (host: string, domain: string): boolean => host === domain || host.endsWith('.' + domain)

/** ¿Es una petición de publicidad que se puede cancelar sin riesgo? (ver cabecera). */
export function isAdRequest(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
  const host = parsed.hostname.toLowerCase()
  if (AD_HOSTS.some((d) => isUnder(host, d))) return true
  if (isUnder(host, 'youtube.com') && parsed.pathname.startsWith('/pagead/')) return true
  return false
}
