/** Parte del estado de Webamp que decide si Play debe arrancar la primera pista. */
export interface PlayFirstState {
  media?: { status?: string }
  playlist?: { currentTrack?: number | string | null; trackOrder?: ReadonlyArray<number | string> }
}

/**
 * Webamp ignora Play si está detenido, no hay pista seleccionada y la lista tiene pistas. En ese
 * caso devuelve el id de la primera pista de la lista (la que hay que reproducir); si no aplica,
 * null (Play funciona como siempre).
 */
export function firstTrackToPlay(state: PlayFirstState): number | string | null {
  const status = state.media?.status ?? 'STOPPED'
  if (status !== 'STOPPED') return null
  const playlist = state.playlist
  if (playlist?.currentTrack != null) return null
  const first = playlist?.trackOrder?.[0]
  return first === undefined ? null : first
}
