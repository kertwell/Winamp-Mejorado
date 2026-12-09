import { describe, expect, it } from 'vitest'
import { firstTrackToPlay } from './playFirst'

describe('firstTrackToPlay', () => {
  it('detenido, sin pista seleccionada y con lista: la primera', () => {
    expect(firstTrackToPlay({ media: { status: 'STOPPED' }, playlist: { currentTrack: null, trackOrder: [7, 8, 9] } })).toBe(7)
  })
  it('el id 0 también cuenta', () => {
    expect(firstTrackToPlay({ media: { status: 'STOPPED' }, playlist: { currentTrack: null, trackOrder: [0, 1] } })).toBe(0)
  })
  it('con una pista seleccionada, Play es el de siempre', () => {
    expect(firstTrackToPlay({ media: { status: 'STOPPED' }, playlist: { currentTrack: 8, trackOrder: [7, 8] } })).toBeNull()
  })
  it('sonando o en pausa: no', () => {
    expect(firstTrackToPlay({ media: { status: 'PLAYING' }, playlist: { currentTrack: null, trackOrder: [7] } })).toBeNull()
    expect(firstTrackToPlay({ media: { status: 'PAUSED' }, playlist: { currentTrack: null, trackOrder: [7] } })).toBeNull()
  })
  it('lista vacía o estado incompleto: no', () => {
    expect(firstTrackToPlay({ media: { status: 'STOPPED' }, playlist: { currentTrack: null, trackOrder: [] } })).toBeNull()
    expect(firstTrackToPlay({})).toBeNull()
  })
})
