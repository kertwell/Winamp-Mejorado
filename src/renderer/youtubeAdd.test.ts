import { describe, expect, it, vi } from 'vitest'
import type { YtTrack } from '@shared/types'
import { addYouTube, formatDuration, trackLabel } from './youtubeAdd'

const track = (id: string, extra: Partial<YtTrack> = {}): YtTrack => ({
  id,
  title: `Tema ${id}`,
  artist: 'Artista',
  durationMs: 213_000,
  ...extra
})

describe('trackLabel', () => {
  it('une artista y título', () => {
    expect(trackLabel(track('aaaaaaaaaaa'))).toBe('Artista - Tema aaaaaaaaaaa')
  })
  it('sin artista muestra solo el título', () => {
    expect(trackLabel(track('aaaaaaaaaaa', { artist: '' }))).toBe('Tema aaaaaaaaaaa')
    expect(trackLabel(track('aaaaaaaaaaa', { artist: '   ' }))).toBe('Tema aaaaaaaaaaa')
  })
})

describe('formatDuration', () => {
  it('formatea m:ss y h:mm:ss', () => {
    expect(formatDuration(213_000)).toBe('3:33')
    expect(formatDuration(3_725_000)).toBe('1:02:05')
    expect(formatDuration(0)).toBe('')
  })
})

describe('addYouTube', () => {
  it('con lista vacía no hace nada', () => {
    const appendTracks = vi.fn()
    addYouTube({ appendTracks }, [])
    expect(appendTracks).not.toHaveBeenCalled()
  })

  it('agrega todas las pistas en una sola llamada y en orden, con duración en segundos', () => {
    const appendTracks = vi.fn()
    addYouTube({ appendTracks }, [track('aaaaaaaaaaa'), track('bbbbbbbbbbb', { artist: '', durationMs: 90_500, album: 'Disco' })])
    expect(appendTracks).toHaveBeenCalledTimes(1)
    expect(appendTracks.mock.calls[0]![0]).toEqual([
      { url: 'yt://aaaaaaaaaaa', duration: 213, metaData: { artist: 'Artista', title: 'Tema aaaaaaaaaaa' } },
      { url: 'yt://bbbbbbbbbbb', duration: 91, metaData: { artist: '', title: 'Tema bbbbbbbbbbb', album: 'Disco' } }
    ])
  })

  it('sin duración conocida no manda duration', () => {
    const appendTracks = vi.fn()
    addYouTube({ appendTracks }, [track('aaaaaaaaaaa', { durationMs: 0 })])
    expect(appendTracks.mock.calls[0]![0][0]).not.toHaveProperty('duration')
  })
})
