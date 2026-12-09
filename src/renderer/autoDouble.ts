import { wantDoubled } from '@shared/autoDouble'

interface WebampLike {
  store: { dispatch(action: { type: string }): unknown; getState(): unknown; subscribe(cb: () => void): () => void }
}

/**
 * Tamaño doble automático: si la lista se agranda hasta ≥ 550 px, la ventana principal y el
 * ecualizador pasan a tamaño doble (casi igualan su ancho); al achicarla vuelven a normal. Solo
 * reacciona cuando cambia lo que se desea (así un Ctrl+D manual dura hasta el siguiente cruce).
 */
export function installAutoDouble(webamp: WebampLike): () => void {
  let lastWant: boolean | null = null
  let frame = 0
  const doubled = (): boolean => (webamp.store.getState() as { display?: { doubled?: boolean } }).display?.doubled === true
  const check = (): void => {
    frame = 0
    const width = document.getElementById('playlist-window')?.getBoundingClientRect().width ?? 0
    const want = wantDoubled(width)
    if (want === lastWant) return
    lastWant = want
    if (want !== doubled()) webamp.store.dispatch({ type: 'TOGGLE_DOUBLESIZE_MODE' })
  }
  const schedule = (): void => {
    if (frame === 0) frame = requestAnimationFrame(check)
  }
  const observer = new ResizeObserver(schedule)
  let observed: Element | null = null
  const unsubscribe = webamp.store.subscribe(() => {
    const el = document.getElementById('playlist-window')
    if (el !== observed) {
      if (observed) observer.unobserve(observed)
      observed = el
      if (el) observer.observe(el)
    }
    schedule()
  })
  schedule()
  return () => {
    unsubscribe()
    observer.disconnect()
    if (frame !== 0) cancelAnimationFrame(frame)
  }
}
