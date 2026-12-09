import type { AppCommand, AppSession } from './appRemote'

/** Botones de transporte de la ventana principal de Webamp que pueden controlar una app remota. */
export type TransportButton = 'play' | 'pause' | 'stop' | 'next' | 'previous'

export const TRANSPORT_BUTTONS: readonly TransportButton[] = ['play', 'pause', 'stop', 'next', 'previous']

/**
 * Qué app remota (Spotify / Apple Music) controlan los botones principales: la que está sonando;
 * si ninguna suena, la primera con una pista cargada; si no hay nada, ninguna.
 */
export function pickRemoteSession(sessions: readonly AppSession[]): AppSession | null {
  return sessions.find((s) => s.isPlaying) ?? sessions.find((s) => s.title !== '' || s.artist !== '') ?? null
}

/**
 * "Control remoto activo": persiste mientras la app remota esté pausada tras haber sonado, para
 * poder reanudarla con el botón Play. Se apaga en cuanto Webamp reproduce su propio audio.
 */
export function nextRemoteActive(active: boolean, webampStatus: string, remote: AppSession | null): boolean {
  if (webampStatus === 'PLAYING') return false
  if (remote === null) return false
  return active || remote.isPlaying
}

/**
 * Qué hace un botón principal:
 * - `null`: lo maneja Webamp como siempre (suena/pausó su propio audio o no hay app remota activa);
 * - `'none'`: se traga el clic sin hacer nada (p. ej. Play con la app ya sonando);
 * - un comando: se envía a la app remota.
 */
export function routeTransport(
  button: TransportButton,
  webampStatus: string,
  remote: AppSession | null,
  remoteActive: boolean
): AppCommand | 'none' | null {
  if (remote === null || webampStatus !== 'STOPPED') return null
  if (!remote.isPlaying && !remoteActive) return null
  switch (button) {
    case 'next':
      return 'next'
    case 'previous':
      return 'previous'
    case 'play':
      return remote.isPlaying ? 'none' : 'play'
    // Spotify/Apple casi nunca aceptan "stop" por SMTC: se traduce a pausa.
    case 'pause':
    case 'stop':
      return remote.isPlaying ? 'pause' : 'none'
  }
}
