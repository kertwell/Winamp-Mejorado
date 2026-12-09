import { afterEach, describe, expect, it, vi } from 'vitest'
import { installYouTubeEq, EQ_SEND_MS } from './youtubeEq'
import type { EqSettings } from '@shared/equalizer'

const sliders = (over: Record<string, number> = {}) => ({
  preamp: 50, 60: 50, 170: 50, 310: 50, 600: 50, 1000: 50, 3000: 50, 6000: 50, 12000: 50, 14000: 50, 16000: 50, ...over
})

function fakeStore(equalizer: unknown) {
  let state: { equalizer: unknown; media: Record<string, unknown> } = { equalizer, media: { status: 'STOPPED', balance: 0 } }
  const listeners = new Set<() => void>()
  return {
    getState: () => state,
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    set(next: Partial<typeof state>) {
      state = { ...state, ...next }
      for (const fn of listeners) fn()
    },
    listeners
  }
}

describe('installYouTubeEq', () => {
  afterEach(() => vi.useRealTimers())

  it('envía el EQ inicial y luego solo cuando cambia el slice equalizer (con throttle)', () => {
    vi.useFakeTimers()
    const store = fakeStore({ on: true, auto: false, sliders: sliders() })
    const sent: EqSettings[] = []
    installYouTubeEq(store, async (eq) => void sent.push(eq))
    expect(sent).toEqual([{ on: true, preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], balance: 0, mono: false }])
    // Cambio de otro slice: nada.
    store.set({ media: { status: 'PLAYING', balance: 0 } })
    vi.advanceTimersByTime(EQ_SEND_MS * 2)
    expect(sent).toHaveLength(1)
    // Arrastre de un slider: varios cambios → uno por intervalo, el último.
    store.set({ equalizer: { on: true, auto: false, sliders: sliders({ 60: 60 }) } })
    store.set({ equalizer: { on: true, auto: false, sliders: sliders({ 60: 80 }) } })
    store.set({ equalizer: { on: true, auto: false, sliders: sliders({ 60: 100 }) } })
    // El primero sale ya (intervalo libre), el intermedio se descarta y el último sale al vencer.
    expect(sent).toHaveLength(2)
    expect(sent[1].bands[0]).toBe(2.4)
    vi.advanceTimersByTime(EQ_SEND_MS)
    expect(sent).toHaveLength(3)
    expect(sent[2].bands[0]).toBe(12)
    // Apagar el EQ también se envía.
    vi.advanceTimersByTime(EQ_SEND_MS)
    store.set({ equalizer: { on: false, auto: false, sliders: sliders({ 60: 100 }) } })
    vi.advanceTimersByTime(EQ_SEND_MS)
    expect(sent.at(-1)?.on).toBe(false)
  })

  it('el balance (state.media.balance) y el modo mono también se envían', () => {
    vi.useFakeTimers()
    const store = fakeStore({ on: true, sliders: sliders() })
    let mono = false
    const sent: EqSettings[] = []
    const handle = installYouTubeEq(store, async (eq) => void sent.push(eq), { mono: () => mono })
    vi.advanceTimersByTime(EQ_SEND_MS)
    store.set({ media: { status: 'PLAYING', balance: -50 } })
    expect(sent.at(-1)?.balance).toBe(-0.5)
    vi.advanceTimersByTime(EQ_SEND_MS)
    mono = true
    handle.refresh()
    expect(sent.at(-1)?.mono).toBe(true)
    expect(sent).toHaveLength(3)
  })

  it('un fallo del envío no rompe nada y la baja deja de escuchar', async () => {
    vi.useFakeTimers()
    const store = fakeStore({ on: true, sliders: sliders() })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const send = vi.fn(async () => {
      throw new Error('x')
    })
    const off = installYouTubeEq(store, send)
    await Promise.resolve()
    expect(error).toHaveBeenCalled()
    off()
    expect(store.listeners.size).toBe(0)
    store.set({ equalizer: { on: false, sliders: sliders() } })
    vi.advanceTimersByTime(EQ_SEND_MS * 2)
    expect(send).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })
})
