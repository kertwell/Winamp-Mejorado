import { createThrottle, eqFromWebamp, type EqSettings } from '@shared/equalizer'

/** Como mucho un envío del EQ cada tanto al arrastrar un slider. */
export const EQ_SEND_MS = 100

interface EqStore {
  getState(): unknown
  subscribe(listener: () => void): () => void
}

export interface YouTubeEqOptions {
  /** Modo mono actual (lo maneja `monoMode.ts`; tras cambiarlo hay que llamar a `refresh()`). */
  mono?: () => boolean
}

export type YouTubeEqHandle = (() => void) & { refresh(): void }

/**
 * Lleva el ecualizador (`state.equalizer`: on, sliders 0..100), el balance (`state.media.balance`)
 * y el modo mono al audio de YouTube: los convierte (dB, -1..1) y los envía con throttle al proceso
 * principal, que los aplica en la página oculta de YouTube Music (ver `@shared/equalizer`). El audio
 * local ya lo procesa la propia `Media` de Webamp. Envía el estado inicial al instalarse y después
 * solo cuando cambia el EQ o el balance, o con `refresh()` (mono). Devuelve la baja.
 */
export function installYouTubeEq(
  store: EqStore,
  send: (eq: EqSettings) => Promise<void>,
  options: YouTubeEqOptions = {}
): YouTubeEqHandle {
  const throttle = createThrottle<EqSettings>((eq) => {
    send(eq).catch((error: unknown) => console.error('No se pudo aplicar el ecualizador a YouTube', error))
  }, EQ_SEND_MS)
  const read = (): { equalizer: unknown; balance: unknown } => {
    const state = store.getState() as { equalizer?: unknown; media?: { balance?: unknown } } | null
    return { equalizer: state?.equalizer, balance: state?.media?.balance }
  }
  let last = read()
  const push = (): void => throttle.push(eqFromWebamp(last.equalizer, last.balance, options.mono?.() === true))
  push()
  const off = store.subscribe(() => {
    const current = read()
    // El reducer de Webamp devuelve el mismo objeto mientras el EQ no cambia; el balance es un número.
    if (current.equalizer === last.equalizer && current.balance === last.balance) return
    last = current
    push()
  })
  return Object.assign(
    () => {
      off()
      throttle.cancel()
    },
    { refresh: push }
  )
}
