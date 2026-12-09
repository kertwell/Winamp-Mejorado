import { indicatorState, monoChannelConfig } from '@shared/equalizer'

/**
 * Modo MONO (propio de Winap-Mejorado): L+R a los dos canales.
 *
 * - Interacción: clic en la etiqueta "mono" del indicador mono/estéreo de la ventana principal
 *   (`#main-window #mono`, Webamp 2.3.1) lo enciende; clic en "stereo" (`#stereo`) lo apaga. Se
 *   escucha en fase de captura y solo esos dos clics se detienen.
 * - Indicador: Webamp lo enciende según `channels` de la pista actual (clase `selected` puesta por
 *   React). Con el modo mono se fuerza "mono" con la misma clase; como React reescribe `className`
 *   cuando cambian los canales (o vuelve a montar la ventana), un `MutationObserver` lo vuelve a
 *   imponer mientras el modo esté encendido. Al apagarlo se deja lo que diría Webamp.
 * - Audio local: la `Media` de Webamp conecta `ElementSource → _staticSource (GainNode "noop") →
 *   preamp/filtros o directo → balance (upmix estéreo "speakers") → volumen`. Se pone
 *   `_staticSource` en 1 canal explícito (`monoChannelConfig`): mezcla L+R y el upmix del balance lo
 *   devuelve a estéreo con L = R. El nodo vive lo que la `Media` (no cambia entre temas ni al
 *   encender/apagar el EQ, que solo reconecta su salida). Apagado = config por defecto del GainNode.
 * - YouTube: viaja con el EQ (`youtubeEq.ts` → `yt:set-eq`, `mono`).
 * - Spotify / Apple Music suenan en sus apps de escritorio: no les afecta.
 */

interface Closest {
  closest?: (selector: string) => unknown
}

/** ¿El clic fue en "mono" o "stereo" del indicador de la ventana principal? */
export function monoClickTarget(target: Closest | null | undefined): 'mono' | 'stereo' | null {
  if (!target || typeof target.closest !== 'function') return null
  if (target.closest('#main-window #mono')) return 'mono'
  if (target.closest('#main-window #stereo')) return 'stereo'
  return null
}

/** Canales de la pista actual según el store de Webamp (`tracks[playlist.currentTrack].channels`). */
export function currentChannels(state: unknown): number | null {
  const s = state as { playlist?: { currentTrack?: unknown }; tracks?: Record<string, { channels?: unknown } | undefined> } | null
  const id = s?.playlist?.currentTrack
  if (id == null || (typeof id !== 'number' && typeof id !== 'string')) return null
  const channels = s?.tracks?.[String(id)]?.channels
  return typeof channels === 'number' ? channels : null
}

interface ChannelNode {
  channelCount?: number
  channelCountMode?: string
  channelInterpretation?: string
}

/** Aplica (o quita) la mezcla a mono en un nodo de Web Audio. `false` si no parece un nodo. */
export function applyMonoToNode(node: ChannelNode | undefined | null, mono: boolean): boolean {
  if (!node || typeof node.channelCount !== 'number') return false
  const cfg = monoChannelConfig(mono)
  node.channelCount = cfg.channelCount
  node.channelCountMode = cfg.channelCountMode
  node.channelInterpretation = cfg.channelInterpretation
  return true
}

export interface MonoModeDeps {
  webamp: { media: unknown; store: { getState(): unknown; subscribe(listener: () => void): () => void } }
  initial: boolean
  save(on: boolean): void
  /** Avisa el cambio (p. ej. para reenviar el EQ de YouTube). */
  onChange(on: boolean): void
  notify?(text: string): void
}

export interface MonoModeHandle {
  isOn(): boolean
  set(on: boolean): void
}

export function installMonoMode(deps: MonoModeDeps): MonoModeHandle {
  let on = deps.initial
  const staticSource = (): ChannelNode | undefined => (deps.webamp.media as { _staticSource?: ChannelNode })._staticSource

  const paint = (): void => {
    const want = indicatorState(on, currentChannels(deps.webamp.store.getState()))
    const mono = document.querySelector('#main-window #mono')
    const stereo = document.querySelector('#main-window #stereo')
    // Solo se escribe si difiere (si no, el observador se dispararía a sí mismo sin fin).
    if (mono && mono.classList.contains('selected') !== want.mono) mono.classList.toggle('selected', want.mono)
    if (stereo && stereo.classList.contains('selected') !== want.stereo) stereo.classList.toggle('selected', want.stereo)
  }

  const observer = new MutationObserver(() => {
    if (on) paint()
  })
  observer.observe(document.getElementById('webamp') ?? document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class']
  })

  const apply = (): void => {
    if (!applyMonoToNode(staticSource(), on) && on) {
      console.error('Modo mono: esta versión de Webamp no expone su grafo; solo se aplica a YouTube')
    }
    paint()
  }

  const set = (next: boolean): void => {
    if (next === on) return
    on = next
    apply()
    deps.save(on)
    deps.onChange(on)
    deps.notify?.(on ? 'Modo mono' : 'Modo estéreo')
  }

  window.addEventListener(
    'click',
    (event) => {
      const which = monoClickTarget(event.target as Closest | null)
      if (!which) return
      event.preventDefault()
      event.stopPropagation()
      set(which === 'mono')
    },
    true
  )

  apply()
  return { isOn: () => on, set }
}
