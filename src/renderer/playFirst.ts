import { firstTrackToPlay, type PlayFirstState } from '@shared/playFirst'

interface WebampLike {
  store: { getState(): unknown; dispatch(action: { type: string; id?: unknown }): unknown }
  play(): void
}

/**
 * Play que, si no hay pista seleccionada, empieza por la primera de la lista (Webamp, en ese caso,
 * no hace nada). Lo usan el botón Play y las órdenes remotas (teléfono).
 */
export function playOrStartFirst(webamp: WebampLike): void {
  const first = firstTrackToPlay(webamp.store.getState() as PlayFirstState)
  if (first !== null) webamp.store.dispatch({ type: 'PLAY_TRACK', id: first })
  else webamp.play()
}

/** El botón Play de la ventana principal usa `playOrStartFirst`. Devuelve la baja. */
export function installPlayFirst(webamp: WebampLike): () => void {
  const onClick = (event: MouseEvent): void => {
    if ((event.target as Element | null)?.closest?.('#play') == null) return
    if (firstTrackToPlay(webamp.store.getState() as PlayFirstState) === null) return
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()
    playOrStartFirst(webamp)
  }
  window.addEventListener('click', onClick, true)
  return () => window.removeEventListener('click', onClick, true)
}
