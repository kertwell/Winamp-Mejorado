import { describe, expect, it } from 'vitest'
import { readRemoteState } from './remote'

describe('readRemoteState', () => {
  it('lee pista actual, estado y volumen del store de Webamp', () => {
    const s = readRemoteState(
      {
        media: { status: 'PLAYING', timeElapsed: 42, volume: 70 },
        playlist: { currentTrack: 3 },
        tracks: { 3: { title: 'Tema', artist: 'Artista', duration: 180 } }
      },
      false
    )
    expect(s).toMatchObject({ status: 'playing', playing: true, title: 'Tema', artist: 'Artista', position: 42, duration: 180, volume: 70, muted: false })
  })

  it('sin pista o sin estado: detenido y vacío', () => {
    const s = readRemoteState({}, true)
    expect(s).toMatchObject({ status: 'stopped', playing: false, title: '', volume: 0, muted: true })
  })

  it('pausa y título por defecto', () => {
    const s = readRemoteState({ media: { status: 'PAUSED' }, playlist: { currentTrack: 1 }, tracks: { 1: { defaultName: 'archivo.mp3' } } }, false)
    expect(s.status).toBe('paused')
    expect(s.title).toBe('archivo.mp3')
  })
})
