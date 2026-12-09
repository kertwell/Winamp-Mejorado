import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { noVideoNoticeFor, createVideoDriver, createSourceFeed, isEditableTarget, wantVideoWindow, type VideoSourceInfo } from './videoToggle'

describe('wantVideoWindow', () => {
  const base = { videoMode: true, source: 'yt' as const, hasVideo: true, playing: true }
  it('interruptor apagado: nunca', () => {
    expect(wantVideoWindow({ ...base, videoMode: false })).toBe(false)
  })
  it('encendido + YouTube con video: sÃ­', () => {
    expect(wantVideoWindow(base)).toBe(true)
  })
  it('encendido + YouTube solo audio: no', () => {
    expect(wantVideoWindow({ ...base, hasVideo: false })).toBe(false)
  })
  it('encendido + fuente local: no (aunque hasVideo quedara viejo)', () => {
    expect(wantVideoWindow({ ...base, source: 'other' })).toBe(false)
  })
  it('en pausa con video: sÃ­ (la ventana se queda)', () => {
    expect(wantVideoWindow({ ...base, playing: false })).toBe(true)
  })
})

describe('createSourceFeed', () => {
  it('entrega la Ãºltima informaciÃ³n a quien se suscribe tarde y deja darse de baja', () => {
    const feed = createSourceFeed()
    const info: VideoSourceInfo = { source: 'yt', hasVideo: true, playing: true }
    feed.push(info)
    const seen: VideoSourceInfo[] = []
    const off = feed.subscribe((i) => seen.push(i))
    expect(seen).toEqual([info])
    off()
    feed.push({ source: 'other', hasVideo: false, playing: false })
    expect(seen).toHaveLength(1)
  })
})

describe('createVideoDriver', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const make = () => {
    const show = vi.fn(() => Promise.resolve())
    const hide = vi.fn(() => Promise.resolve())
    const closed = vi.fn()
    const driver = createVideoDriver({ show, hide, onClosedByUser: closed, debounceMs: 150 })
    return { show, hide, closed, driver }
  }

  it('solo llama al cambiar la decisiÃ³n, tras el anti-rebote', () => {
    const { show, hide, driver } = make()
    driver.want(false)
    vi.advanceTimersByTime(500)
    expect(show).not.toHaveBeenCalled()
    expect(hide).not.toHaveBeenCalled()
    driver.want(true)
    vi.advanceTimersByTime(100)
    expect(show).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60)
    expect(show).toHaveBeenCalledTimes(1)
    driver.want(true)
    driver.want(true)
    vi.advanceTimersByTime(500)
    expect(show).toHaveBeenCalledTimes(1)
    driver.want(false)
    vi.advanceTimersByTime(200)
    expect(hide).toHaveBeenCalledTimes(1)
  })

  it('un parpadeo corto (true y false enseguida) no llama a nada', () => {
    const { show, hide, driver } = make()
    driver.want(true)
    vi.advanceTimersByTime(50)
    driver.want(false)
    vi.advanceTimersByTime(500)
    expect(show).not.toHaveBeenCalled()
    expect(hide).not.toHaveBeenCalled()
  })

  it('la X del usuario con la ventana mostrada avisa una vez y deja el estado en oculto', async () => {
    const { show, closed, driver } = make()
    driver.want(true)
    vi.advanceTimersByTime(200)
    expect(show).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    driver.visibilityChanged(false)
    expect(closed).toHaveBeenCalledTimes(1)
    driver.visibilityChanged(false)
    expect(closed).toHaveBeenCalledTimes(1)
  })

  it('el eco de nuestro propio ocultar no cuenta como cierre del usuario', async () => {
    const show = vi.fn(() => Promise.resolve())
    let release: () => void = () => {}
    const hide = vi.fn(() => new Promise<void>((resolve) => (release = resolve)))
    const closed = vi.fn()
    const driver = createVideoDriver({ show, hide, onClosedByUser: closed, debounceMs: 150 })
    driver.want(true)
    vi.advanceTimersByTime(200)
    driver.want(false)
    vi.advanceTimersByTime(200)
    expect(hide).toHaveBeenCalledTimes(1)
    driver.want(true) // se vuelve a querer mientras el ocultar sigue en curso
    vi.advanceTimersByTime(200)
    driver.visibilityChanged(false) // eco tardÃ­o del ocultar: no es la X del usuario
    release()
    await Promise.resolve()
    expect(closed).not.toHaveBeenCalled()
  })

  it('tras la X, volver a querer la ventana la vuelve a mostrar', async () => {
    const { show, driver } = make()
    driver.want(true)
    vi.advanceTimersByTime(200)
    await Promise.resolve()
    driver.visibilityChanged(false)
    driver.want(true)
    vi.advanceTimersByTime(200)
    expect(show).toHaveBeenCalledTimes(2)
  })

  it('si mostrar falla, la decisiÃ³n se da por no aplicada (se reintenta con el siguiente cambio)', async () => {
    const show = vi.fn(() => Promise.reject(new Error('x')))
    const hide = vi.fn(() => Promise.resolve())
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const driver = createVideoDriver({ show, hide, onClosedByUser: vi.fn(), debounceMs: 10 })
    driver.want(true)
    vi.advanceTimersByTime(20)
    await Promise.resolve()
    await Promise.resolve()
    driver.want(false)
    driver.want(true)
    vi.advanceTimersByTime(20)
    expect(show).toHaveBeenCalledTimes(2)
    err.mockRestore()
  })
})

describe('isEditableTarget (Ctrl+Shift+V no se usa al escribir)', () => {
  it('campos de texto y contenido editable', () => {
    expect(isEditableTarget({ tagName: 'INPUT', type: 'text' })).toBe(true)
    expect(isEditableTarget({ tagName: 'input', type: 'search' })).toBe(true)
    expect(isEditableTarget({ tagName: 'INPUT' })).toBe(true)
    expect(isEditableTarget({ tagName: 'TEXTAREA' })).toBe(true)
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true)
  })
  it('lo demás no', () => {
    expect(isEditableTarget(null)).toBe(false)
    expect(isEditableTarget({ tagName: 'BODY' })).toBe(false)
    expect(isEditableTarget({ tagName: 'BUTTON' })).toBe(false)
    expect(isEditableTarget({ tagName: 'INPUT', type: 'checkbox' })).toBe(false)
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: false })).toBe(false)
  })
})
describe('noVideoNoticeFor', () => {
  const audioOnly: VideoSourceInfo = { source: 'yt', hasVideo: false, playing: true, videoKnown: true, videoId: 'abcdefghijk' }
  it('avisa con el interruptor encendido y un tema solo audio ya medido', () => {
    expect(noVideoNoticeFor(true, audioOnly, '')).toBe('abcdefghijk')
  })
  it('una sola vez por tema', () => {
    expect(noVideoNoticeFor(true, audioOnly, 'abcdefghijk')).toBeNull()
    expect(noVideoNoticeFor(true, { ...audioOnly, videoId: 'zzzzzzzzzzz' }, 'abcdefghijk')).toBe('zzzzzzzzzzz')
  })
  it('no avisa si el interruptor está apagado, el tema tiene video, no está medido o no es de YouTube', () => {
    expect(noVideoNoticeFor(false, audioOnly, '')).toBeNull()
    expect(noVideoNoticeFor(true, { ...audioOnly, hasVideo: true }, '')).toBeNull()
    expect(noVideoNoticeFor(true, { ...audioOnly, videoKnown: false }, '')).toBeNull()
    expect(noVideoNoticeFor(true, { ...audioOnly, source: 'other' }, '')).toBeNull()
    expect(noVideoNoticeFor(true, { ...audioOnly, videoId: '' }, '')).toBeNull()
  })
})
