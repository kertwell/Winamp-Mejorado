import { describe, expect, it } from 'vitest'
import type { YtPlayerState } from '@shared/types'
import { endedByHandoff, END_GRACE_MS, isForeignPlayback, isStalled, nextAction, sourceInfo, STALL_MS, stoppedByWebamp } from './youtubeMedia'
import { wantVideoWindow } from './videoToggle'

const sample = (state: YtPlayerState['state'], extra: Partial<YtPlayerState> = {}): YtPlayerState => ({
  videoId: 'dQw4w9WgXcQ',
  state,
  positionMs: 0,
  durationMs: 213_000,
  ad: false,
  hasVideo: true,
  ...extra
})

describe('nextAction', () => {
  it('da ended solo en la transiciÃ³n a ended', () => {
    expect(nextAction(sample('playing'), sample('ended'))).toBe('ended')
    expect(nextAction(sample('paused'), sample('ended'))).toBe('ended')
    expect(nextAction(sample('buffering'), sample('ended'))).toBe('ended')
  })

  it('no repite ended en cada muestreo', () => {
    expect(nextAction(sample('ended'), sample('ended'))).toBe('none')
  })

  it('no da ended sin un estado previo del mismo video (muestra vieja tras cargar)', () => {
    expect(nextAction(null, sample('ended'))).toBe('none')
    expect(nextAction(sample('playing', { videoId: 'aaaaaaaaaaa' }), sample('ended'))).toBe('none')
  })

  it('tras un error no da ended', () => {
    expect(nextAction(sample('error'), sample('ended'))).toBe('none')
  })

  it('un anuncio que termina no es el fin del tema', () => {
    expect(nextAction(sample('playing', { ad: true }), sample('ended', { ad: true }))).toBe('none')
  })

  it('da error una sola vez desde cualquier estado', () => {
    for (const prev of [null, sample('playing'), sample('unstarted'), sample('buffering'), sample('cued'), sample('ended')]) {
      expect(nextAction(prev, sample('error', { error: 'Video no disponible' }))).toBe('error')
    }
    expect(nextAction(sample('error'), sample('error'))).toBe('none')
  })

  it('un error de otro video (muestra vieja) no cuenta como repetido', () => {
    expect(nextAction(sample('error', { videoId: 'aaaaaaaaaaa' }), sample('error'))).toBe('error')
  })

  it('buffering, paused, playing, cued y unstarted no disparan nada', () => {
    expect(nextAction(sample('playing'), sample('buffering'))).toBe('none')
    expect(nextAction(sample('playing'), sample('paused'))).toBe('none')
    expect(nextAction(sample('buffering'), sample('playing'))).toBe('none')
    expect(nextAction(null, sample('cued'))).toBe('none')
    expect(nextAction(null, sample('unstarted', { ad: true }))).toBe('none')
    expect(nextAction(sample('ended'), sample('playing'))).toBe('none')
  })
})

describe('isForeignPlayback', () => {
  const OWN = 'dQw4w9WgXcQ'
  const other = (state: YtPlayerState['state']): YtPlayerState => sample(state, { videoId: 'kJQP7kiw5Fk' })

  it('otro video sonando despuÃ©s de ver el propio (autoplay de YouTube Music) se detiene', () => {
    expect(isForeignPlayback(OWN, sample('ended'), other('playing'))).toBe(true)
    expect(isForeignPlayback(OWN, sample('playing'), other('playing'))).toBe(true)
  })

  it('las muestras viejas del video anterior, antes de ver el propio, no cuentan', () => {
    expect(isForeignPlayback(OWN, null, other('playing'))).toBe(false)
  })

  it('solo cuenta si el ajeno estÃ¡ sonando, y nunca el propio', () => {
    expect(isForeignPlayback(OWN, sample('ended'), other('cued'))).toBe(false)
    expect(isForeignPlayback(OWN, sample('ended'), other('buffering'))).toBe(false)
    expect(isForeignPlayback(OWN, sample('ended'), sample('playing'))).toBe(false)
  })
})

describe('isStalled', () => {
  const at = 10_000
  it('sonando sin muestras mÃ¡s de STALL_MS = cortado', () => {
    expect(isStalled({ playing: true, accepting: true, lastSampleAt: at }, at + STALL_MS + 1)).toBe(true)
  })
  it('con muestras recientes no', () => {
    expect(isStalled({ playing: true, accepting: true, lastSampleAt: at }, at + 600)).toBe(false)
    expect(isStalled({ playing: true, accepting: true, lastSampleAt: at }, at + STALL_MS)).toBe(false)
  })
  it('en pausa, buffering/anuncio (playing falso) o sin aceptar muestras no aplica', () => {
    expect(isStalled({ playing: false, accepting: true, lastSampleAt: at }, at + 60_000)).toBe(false)
    expect(isStalled({ playing: true, accepting: false, lastSampleAt: at }, at + 60_000)).toBe(false)
  })
  it('acepta un lÃ­mite propio', () => {
    expect(isStalled({ playing: true, accepting: true, lastSampleAt: 0 }, 1001, 1000)).toBe(true)
  })
})

describe('stoppedByWebamp (Siguiente en el último tema / fin de la lista)', () => {
  const yt = { youtube: true, halted: false }
  it('entrar en ENDED con YouTube activo y sin detener ⇒ detener', () => {
    expect(stoppedByWebamp('PLAYING', 'ENDED', yt)).toBe(true)
    expect(stoppedByWebamp('PAUSED', 'ENDED', yt)).toBe(true)
  })
  it('ya detenido, ya en ENDED, otro estado o audio local ⇒ nada', () => {
    expect(stoppedByWebamp('PLAYING', 'ENDED', { youtube: true, halted: true })).toBe(false)
    expect(stoppedByWebamp('ENDED', 'ENDED', yt)).toBe(false)
    expect(stoppedByWebamp('PLAYING', 'STOPPED', yt)).toBe(false)
    expect(stoppedByWebamp('PLAYING', 'ENDED', { youtube: false, halted: false })).toBe(false)
  })
})

describe('sourceInfo (interruptor VIDEO)', () => {
  const base = { youtube: true, halted: false, hasVideo: true, playing: true }
  it('YouTube sonando con video ⇒ yt', () => {
    expect(sourceInfo(base)).toEqual({ source: 'yt', hasVideo: true, playing: true, videoKnown: false, videoId: '' })
  })
  it('pasa el id y si el video ya se midió (para el aviso "sin video")', () => {
    expect(sourceInfo({ ...base, hasVideo: false, videoKnown: true, videoId: 'dQw4w9WgXcQ' })).toEqual({
      source: 'yt', hasVideo: false, playing: true, videoKnown: true, videoId: 'dQw4w9WgXcQ'
    })
  })
  it('fin de la lista (halted tras ended) ⇒ other: la ventana de video se oculta', () => {
    const ended = sourceInfo({ ...base, halted: true, playing: false })
    expect(ended.source).toBe('other')
    expect(wantVideoWindow({ videoMode: true, ...ended })).toBe(false)
  })
  it('archivo local ⇒ other y sin video', () => {
    expect(sourceInfo({ ...base, youtube: false })).toEqual({ source: 'other', hasVideo: false, playing: true, videoKnown: false, videoId: '' })
  })
})
describe('endedByHandoff', () => {
  const OWN_ID = 'dQw4w9WgXcQ'
  const nearEnd = sample('playing', { positionMs: 213_000 - 500 })
  const other = (state: YtPlayerState['state']) => sample(state, { videoId: 'aaaaaaaaaaa' })

  it('da por terminado el tema si YouTube Music relevó otro video cerca del final', () => {
    expect(endedByHandoff(OWN_ID, nearEnd, other('playing'))).toBe(true)
    expect(endedByHandoff(OWN_ID, sample('playing', { positionMs: 213_000 - END_GRACE_MS }), other('buffering'))).toBe(true)
  })

  it('no lo da por terminado en un salto a mitad del tema, sin muestra previa o con anuncio/error', () => {
    expect(endedByHandoff(OWN_ID, sample('playing', { positionMs: 60_000 }), other('playing'))).toBe(false)
    expect(endedByHandoff(OWN_ID, null, other('playing'))).toBe(false)
    expect(endedByHandoff(OWN_ID, { ...nearEnd, ad: true }, other('playing'))).toBe(false)
    expect(endedByHandoff(OWN_ID, { ...nearEnd, state: 'error' }, other('playing'))).toBe(false)
    expect(endedByHandoff(OWN_ID, { ...nearEnd, durationMs: 0 }, other('playing'))).toBe(false)
  })

  it('ignora muestras del propio video o sin video', () => {
    expect(endedByHandoff(OWN_ID, nearEnd, nearEnd)).toBe(false)
    expect(endedByHandoff(OWN_ID, nearEnd, sample('playing', { videoId: '' }))).toBe(false)
  })
})
